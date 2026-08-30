import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { buildCourseChangeReport, buildCourseMetadata } from './courseDataVersioning.js';
import { buildAvailableTermCatalog } from './termCatalog.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const API_URL = 'https://yzcourse.mhy.app/api/yzu';

function getOption(name, fallback) {
    const equalPrefix = `--${name}=`;
    const equalArg = process.argv.find(arg => arg.startsWith(equalPrefix));
    if (equalArg) return equalArg.slice(equalPrefix.length);
    const index = process.argv.indexOf(`--${name}`);
    if (index >= 0 && process.argv[index + 1] && !process.argv[index + 1].startsWith('--')) return process.argv[index + 1];
    return fallback;
}

const YEAR = getOption('year', process.env.YZU_YEAR || '115');
const SMTR = getOption('semester', process.env.YZU_SEMESTER || '1');

const delay = (ms) => new Promise(res => setTimeout(res, ms));
let failedRequestCount = 0;

async function fetchAPI(endpoint, payload) {
    let lastError;
    for (let attempt = 1; attempt <= 3; attempt++) {
        try {
            const res = await fetch(API_URL, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ endpoint, payload }),
                signal: AbortSignal.timeout(20000)
            });
            if (!res.ok) throw new Error(`HTTP error! status: ${res.status}`);
            const data = await res.json();
            return Array.isArray(data) ? data : (data.value || []);
        } catch (error) {
            lastError = error;
            if (attempt < 3) await delay(500 * attempt);
        }
    }
    failedRequestCount++;
    console.error(`Error fetching ${endpoint} after 3 attempts:`, lastError.message);
    return [];
}

async function main() {
    console.log(`Starting full ${YEAR}-${SMTR} course crawler...`);
    
    const outDir = path.resolve(__dirname, '../public/data');
    if (!fs.existsSync(outDir)) {
        fs.mkdirSync(outDir, { recursive: true });
    }
    const suffix = `${YEAR}_${SMTR}`;
    const outFile = path.join(outDir, `courses_${suffix}.json`);
    const metadataFile = path.join(outDir, `course_metadata_${suffix}.json`);
    const changesFile = path.join(outDir, `course_changes_${suffix}.json`);
    const currentTermFile = path.join(outDir, 'current_term.json');
    const termCatalogFile = path.join(outDir, 'available_terms.json');
    let previousCourses = [];
    let previousMetadata = null;
    let previousModifiedAt = null;

    if (fs.existsSync(outFile)) {
        try {
            previousCourses = JSON.parse(fs.readFileSync(outFile, 'utf-8'));
            previousModifiedAt = fs.statSync(outFile).mtime.toISOString();
        } catch (error) {
            console.warn('Existing course data could not be read; change comparison will be skipped.', error.message);
        }
    }
    if (fs.existsSync(metadataFile)) {
        try {
            previousMetadata = JSON.parse(fs.readFileSync(metadataFile, 'utf-8'));
        } catch (error) {
            console.warn('Existing course metadata could not be read.', error.message);
        }
    }

    const depts = await fetchAPI('Get_DeptList_Global_DT', {});
    if (depts.length === 0) throw new Error('No departments returned; existing data was left untouched.');
    console.log(`Found ${depts.length} departments.`);

    const uniqueCourses = new Map();

    for (const dept of depts) {
        for (let degree = 1; degree <= 4; degree++) {
            await delay(50);
            const courses = await fetchAPI('Get_CosListDept_DT', {
                sYear: YEAR,
                sSmtr: SMTR,
                sDeptNo: dept.dept_no,
                sDegree: degree.toString(),
                sLanguage: 'chinese'
            });

            for (const c of courses) {
                // Key includes dept_no and degree to preserve all department/grade offerings
                const key = `${dept.dept_no}_${c.cos_id}_${c.cos_class}_${degree}`;
                if (!uniqueCourses.has(key)) {
                    uniqueCourses.set(key, {
                        ...c,
                        dept_name_s: dept.dept_name_s,
                        dept_no: dept.dept_no,
                        degree: degree.toString()
                    });
                }
            }
        }
        console.log(`Processed [${dept.dept_no}] ${dept.dept_name_s}. Total courses collected: ${uniqueCourses.size}`);
    }

    console.log(`\nFetching schedule times and classrooms for all ${uniqueCourses.size} courses...`);
    const courseList = Array.from(uniqueCourses.values());
    const finalCourses = [];

    // Concurrency pool for fast time fetching
    const CONCURRENCY = 6;
    let completed = 0;

    async function processCourse(course) {
        try {
            const times = await fetchAPI('Get_CosTime_DT', {
                sYear: YEAR,
                sSmtr: SMTR,
                sCos_id: course.cos_id,
                sCos_class: course.cos_class
            });

            const formattedTimes = times.map(t => ({
                schd_time: t.schd_time ? String(t.schd_time).trim() : "時間未定",
                room_id: t.room_id ? String(t.room_id).trim() : "地點未定"
            }));

            return {
                cos_id: course.cos_id,
                cos_class: course.cos_class,
                cos_cname: course.cos_cname,
                cos_ename: course.cos_ename,
                cos_name: course.cos_name || course.cos_cname,
                teacher_name: course.teacher_name ? String(course.teacher_name).trim() : "教師未定",
                credit: course.credit,
                cos_type_name: course.cos_type_name,
                dept_no: course.dept_no,
                dept_name_s: course.dept_name_s,
                degree: course.degree,
                times: formattedTimes.length > 0 ? formattedTimes : [{ schd_time: "時間未定", room_id: "地點未定" }]
            };
        } catch (e) {
            console.error(`Error processing time for ${course.cos_id}_${course.cos_class}:`, e.message);
            return {
                ...course,
                cos_name: course.cos_name || course.cos_cname,
                teacher_name: course.teacher_name ? String(course.teacher_name).trim() : "教師未定",
                times: [{ schd_time: "時間未定", room_id: "地點未定" }]
            };
        } finally {
            completed++;
            if (completed % 200 === 0 || completed === courseList.length) {
                console.log(`Progress: ${completed}/${courseList.length} courses processed...`);
            }
        }
    }

    // Run in parallel batches
    for (let i = 0; i < courseList.length; i += CONCURRENCY) {
        const batch = courseList.slice(i, i + CONCURRENCY);
        const results = await Promise.all(batch.map(processCourse));
        finalCourses.push(...results);
        await delay(50);
    }

    const minimumCourseCount = previousCourses.length > 0
        ? Math.max(200, Math.floor(previousCourses.length * 0.7))
        : 200;
    if (finalCourses.length < minimumCourseCount) {
        throw new Error(`Only ${finalCourses.length} courses were collected (minimum ${minimumCourseCount}); existing data was left untouched.`);
    }

    if (failedRequestCount > 0) {
        console.warn(`${failedRequestCount} API requests failed after retries. Review the generated change report before committing data.`);
    }

    const generatedAt = new Date().toISOString();
    fs.writeFileSync(outFile, JSON.stringify(finalCourses, null, 2), 'utf-8');

    const syllabusFile = path.join(outDir, `allCourseDetails_${suffix}.json`);
    let syllabusCount = 0;
    if (fs.existsSync(syllabusFile)) {
        try {
            syllabusCount = Object.keys(JSON.parse(fs.readFileSync(syllabusFile, 'utf-8'))).length;
        } catch (error) {
            console.warn('Syllabus metadata could not be counted.', error.message);
        }
    }
    const source = {
        courseApi: API_URL,
        syllabusBaseUrl: 'https://portalfun.yzu.edu.tw/cosSelect/'
    };
    const metadata = buildCourseMetadata({
        academicYear: YEAR,
        semester: SMTR,
        courses: finalCourses,
        syllabusCount,
        generatedAt,
        source
    });
    const changes = buildCourseChangeReport({
        academicYear: YEAR,
        semester: SMTR,
        previousCourses,
        currentCourses: finalCourses,
        comparedTo: previousMetadata?.generatedAt || previousModifiedAt,
        generatedAt
    });
    fs.writeFileSync(metadataFile, JSON.stringify(metadata, null, 2) + '\n', 'utf-8');
    fs.writeFileSync(changesFile, JSON.stringify(changes, null, 2) + '\n', 'utf-8');
    let existingTermCatalog = {};
    if (fs.existsSync(termCatalogFile)) {
        try {
            existingTermCatalog = JSON.parse(fs.readFileSync(termCatalogFile, 'utf-8'));
        } catch (error) {
            console.warn('Existing term catalog could not be read; rebuilding it from course files.', error.message);
        }
    }
    const activeTerm = process.argv.includes('--activate')
        ? { academicYear: YEAR, semester: SMTR }
        : existingTermCatalog.defaultTerm;
    fs.writeFileSync(termCatalogFile, JSON.stringify(buildAvailableTermCatalog({
        existingCatalog: existingTermCatalog,
        courseFileNames: fs.readdirSync(outDir),
        defaultTerm: activeTerm,
    }), null, 2) + '\n', 'utf-8');
    if (process.argv.includes('--activate')) {
        fs.writeFileSync(currentTermFile, JSON.stringify({
            academicYear: YEAR,
            semester: SMTR,
            activatedAt: generatedAt
        }, null, 2) + '\n', 'utf-8');
        console.log(`Activated ${YEAR}-${SMTR} as the website's current term.`);
    }
    
    const stats = fs.statSync(outFile);
    console.log(`\n=== CRAWL COMPLETE ===`);
    console.log(`Total departments processed: ${depts.length}`);
    console.log(`Total unique courses saved: ${finalCourses.length}`);
    console.log(`File size: ${(stats.size / 1024).toFixed(2)} KB`);
    console.log(`Data version: ${metadata.dataVersion}`);
    console.log(`Changes: +${changes.summary.added} / ~${changes.summary.updated} / -${changes.summary.removed}`);

    // Verify 906
    const dept906 = finalCourses.filter(c => c.dept_no === '906');
    const deg1 = dept906.filter(c => c.degree === '1').length;
    const deg2 = dept906.filter(c => c.degree === '2').length;
    console.log(`\nVerification 906 (國際語言文化中心): Total=${dept906.length} (1年級=${deg1}, 2年級=${deg2})`);
}

main().catch(console.error);
