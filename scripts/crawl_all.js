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
    console.log('Starting crawler...');
    
    // Create output directory
    const outDir = path.resolve(__dirname, '../public/data');
    if (!fs.existsSync(outDir)) {
        fs.mkdirSync(outDir, { recursive: true });
    }

    const depts = await fetchAPI('Get_DeptList_Global_DT', {});
    console.log(`Found ${depts.length} departments.`);

    const uniqueCourses = new Map();

    for (const dept of depts) {
        for (let degree = 1; degree <= 4; degree++) {
            await delay(150); // rate limiting
            const courses = await fetchAPI('Get_CosListDept_DT', {
                sYear: YEAR,
                sSmtr: SMTR,
                sDeptNo: dept.dept_no,
                sDegree: degree.toString(),
                sLanguage: 'chinese'
            });

            for (const c of courses) {
                const key = `${c.cos_id}_${c.cos_class}`;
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
        console.log(`Processed dept ${dept.dept_name_s || dept.dept_no}. Unique courses so far: ${uniqueCourses.size}`);
    }

    console.log(`Fetching time slots for ${uniqueCourses.size} courses...`);
    let count = 0;
    const finalCourses = [];

    for (const [key, course] of uniqueCourses.entries()) {
        await delay(100); // rate limiting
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

        const finalCourse = {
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

        finalCourses.push(finalCourse);
        count++;
        if (count % 100 === 0) console.log(`Fetched times for ${count}/${uniqueCourses.size} courses`);
    }

    const outFile = path.join(outDir, 'courses_115_1.json');
    fs.writeFileSync(outFile, JSON.stringify(finalCourses, null, 2), 'utf-8');
    
    const stats = fs.statSync(outFile);
    console.log(`\n--- SUMMARY ---`);
    console.log(`Departments processed: ${depts.length}`);
    console.log(`Unique courses found: ${finalCourses.length}`);
    console.log(`File size: ${(stats.size / 1024).toFixed(2)} KB`);
    console.log(`Sample courses:`);
    console.log(JSON.stringify(finalCourses.slice(0, 3), null, 2));
}

main().catch(console.error);
