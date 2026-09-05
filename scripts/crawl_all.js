import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const API_URL = 'https://yzcourse.mhy.app/api/yzu';
const YEAR = '115';
const SMTR = '1';
// Keep this public-data refresh deliberately gentle.  One request is made at a
// time and each is separated by at least two seconds plus a small jitter.
const MIN_REQUEST_INTERVAL_MS = 2_000;
const JITTER_MAX_MS = 500;
const MAX_RETRIES = 2;

const delay = (ms) => new Promise(res => setTimeout(res, ms));
let lastRequestAt = 0;

async function waitForRequestSlot() {
    const elapsed = Date.now() - lastRequestAt;
    const minimumWait = Math.max(0, MIN_REQUEST_INTERVAL_MS - elapsed);
    const jitter = Math.floor(Math.random() * (JITTER_MAX_MS + 1));
    if (minimumWait + jitter > 0) await delay(minimumWait + jitter);
    lastRequestAt = Date.now();
}

async function fetchAPI(endpoint, payload) {
    let lastError;
    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
        try {
            await waitForRequestSlot();
            const res = await fetch(API_URL, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ endpoint, payload })
            });
            if (!res.ok) {
                throw new Error(`HTTP ${res.status}${res.status === 429 ? ' (rate limited)' : ''}`);
            }
            const data = await res.json();
            return Array.isArray(data) ? data : (data.value || []);
        } catch (error) {
            lastError = error;
            if (attempt < MAX_RETRIES) {
                const backoffMs = 5_000 * (2 ** attempt);
                console.warn(`${endpoint} attempt ${attempt + 1} failed (${error.message}); retrying in ${backoffMs / 1000}s.`);
                await delay(backoffMs);
            }
        }
    }
    throw new Error(`${endpoint} failed after ${MAX_RETRIES + 1} attempts: ${lastError.message}`);
}

function courseKey(course) {
    return `${course.dept_no}|${course.degree}|${course.cos_id}|${course.cos_class}`;
}

function compareCourses(previous, current) {
    const previousByKey = new Map(previous.map(course => [courseKey(course), JSON.stringify(course)]));
    const currentByKey = new Map(current.map(course => [courseKey(course), JSON.stringify(course)]));
    const added = [];
    const removed = [];
    const changed = [];

    for (const [key, value] of currentByKey) {
        if (!previousByKey.has(key)) added.push(key);
        else if (previousByKey.get(key) !== value) changed.push(key);
    }
    for (const key of previousByKey.keys()) {
        if (!currentByKey.has(key)) removed.push(key);
    }
    return { added, removed, changed };
}

async function main() {
    console.log('Starting full 115-1 course crawler...');
    
    const outDir = path.resolve(__dirname, '../public/data');
    if (!fs.existsSync(outDir)) {
        fs.mkdirSync(outDir, { recursive: true });
    }

    const depts = await fetchAPI('Get_DeptList_Global_DT', {});
    if (depts.length === 0) {
        throw new Error('Department list was empty; keeping the existing course file unchanged.');
    }
    console.log(`Found ${depts.length} departments.`);

    const uniqueCourses = new Map();

    for (const dept of depts) {
        for (let degree = 1; degree <= 4; degree++) {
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

    let completed = 0;

    async function processCourse(course) {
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

        completed++;
        if (completed % 10 === 0 || completed === courseList.length) {
            console.log(`Progress: ${completed}/${courseList.length} courses processed...`);
        }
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
    }

    // Deliberately serial: one schedule lookup at a time.
    for (const course of courseList) {
        finalCourses.push(await processCourse(course));
    }

    const outFile = path.join(outDir, 'courses_115_1.json');
    const previousCourses = fs.existsSync(outFile)
        ? JSON.parse(fs.readFileSync(outFile, 'utf-8'))
        : [];
    const changes = compareCourses(previousCourses, finalCourses);
    const tempFile = `${outFile}.tmp-${process.pid}`;
    fs.writeFileSync(tempFile, JSON.stringify(finalCourses, null, 2), 'utf-8');
    fs.renameSync(tempFile, outFile);
    
    const stats = fs.statSync(outFile);
    console.log(`\n=== CRAWL COMPLETE ===`);
    console.log(`Total departments processed: ${depts.length}`);
    console.log(`Total unique courses saved: ${finalCourses.length}`);
    console.log(`File size: ${(stats.size / 1024).toFixed(2)} KB`);
    console.log(`Changes vs previous file: added=${changes.added.length}, removed=${changes.removed.length}, changed=${changes.changed.length}`);

    // Verify 906
    const dept906 = finalCourses.filter(c => c.dept_no === '906');
    const deg1 = dept906.filter(c => c.degree === '1').length;
    const deg2 = dept906.filter(c => c.degree === '2').length;
    console.log(`\nVerification 906 (國際語言文化中心): Total=${dept906.length} (1年級=${deg1}, 2年級=${deg2})`);
}

main().catch(console.error);
