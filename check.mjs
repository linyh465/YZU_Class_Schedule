
import fs from 'fs';
import { courseDatabase_115 } from './src/data.js';

const courseDetails = JSON.parse(fs.readFileSync('./src/courseDetails.json', 'utf8'));

const errors = [];
for (const course of courseDatabase_115) {
    let idGrade = null;
    const matchId = course.baseId.match(/[a-zA-Z]+(\d)/);
    if (matchId && matchId[1]) {
        idGrade = parseInt(matchId[1]);
    }

    let trueGrade = null;
    const details = courseDetails[course.id];
    if (details && details.deptClass) {
        const matchTrue = details.deptClass.match(/(\d)年級/);
        if (matchTrue && matchTrue[1]) {
            trueGrade = parseInt(matchTrue[1]);
        }
    }

    if (idGrade !== null && trueGrade !== null && idGrade !== trueGrade) {
        errors.push({ id: course.id, name: course.name, idGrade, trueGrade });
    }
}

console.log(errors);

