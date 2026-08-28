import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const API_URL = 'https://yzcourse.mhy.app/api/yzu';
const YEAR = '115';
const SMTR = '1';

const delay = (ms) => new Promise(res => setTimeout(res, ms));

async function fetchAPI(endpoint, payload) {
    try {
        const res = await fetch(API_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ endpoint, payload })
        });
        if (!res.ok) throw new Error(`HTTP error! status: ${res.status}`);
        const data = await res.json();
        return Array.isArray(data) ? data : (data.value || []);
    } catch (error) {
        console.error(`Error fetching ${endpoint}:`, error.message);
        return [];
    }
}

async function main() {
    console.log('Starting full 115-1 course crawler...');
    
    const outDir = path.resolve(__dirname, '../public/data');
    if (!fs.existsSync(outDir)) {
        fs.mkdirSync(outDir, { recursive: true });
    }

    const depts = await fetchAPI('Get_DeptList_Global_DT', {});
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

    const outFile = path.join(outDir, 'courses_115_1.json');
    fs.writeFileSync(outFile, JSON.stringify(finalCourses, null, 2), 'utf-8');
    
    const stats = fs.statSync(outFile);
    console.log(`\n=== CRAWL COMPLETE ===`);
    console.log(`Total departments processed: ${depts.length}`);
    console.log(`Total unique courses saved: ${finalCourses.length}`);
    console.log(`File size: ${(stats.size / 1024).toFixed(2)} KB`);

    // Verify 906
    const dept906 = finalCourses.filter(c => c.dept_no === '906');
    const deg1 = dept906.filter(c => c.degree === '1').length;
    const deg2 = dept906.filter(c => c.degree === '2').length;
    console.log(`\nVerification 906 (國際語言文化中心): Total=${dept906.length} (1年級=${deg1}, 2年級=${deg2})`);
}

main().catch(console.error);
