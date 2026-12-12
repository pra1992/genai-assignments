"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.experienceFromDateRanges = experienceFromDateRanges;
const MONTHS = [
    "jan", "feb", "mar", "apr", "may", "jun",
    "jul", "aug", "sep", "oct", "nov", "dec"
];
const PART = String.raw `(?:(?:(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?,?\s+)|(?:(\d{1,2})\s*[/.-]\s*))?((?:19|20)\d{2})`;
const RANGE = new RegExp(`${PART}\\s*(?:-|\\u2013|\\u2014|to)\\s*(?:(present|current|now|till date|till now|ongoing)|${PART})`, "gi");
function monthIndex(name, numeric, fallback = 0) {
    if (name)
        return MONTHS.indexOf(name.toLowerCase().slice(0, 3));
    if (numeric) {
        const value = Number(numeric);
        if (value >= 1 && value <= 12)
            return value - 1;
    }
    return fallback;
}
const EDUCATION_LINE = /bachelor|master|b\.?tech|m\.?tech|b\.?e\b|b\.?sc|m\.?sc|mba|diploma|university|college|school|degree|hsc|ssc|cgpa/i;
/** Total experience in years from date ranges such as "Jan 2018 - Present". */
function experienceFromDateRanges(lines, now = new Date()) {
    const nowMonths = now.getFullYear() * 12 + now.getMonth();
    const intervals = [];
    for (const line of lines) {
        if (EDUCATION_LINE.test(line))
            continue;
        for (const match of line.matchAll(RANGE)) {
            const start = Number(match[3]) * 12 + monthIndex(match[1], match[2], 0);
            const end = match[4]
                ? nowMonths
                : Number(match[7]) * 12 + monthIndex(match[5], match[6], 11);
            if (end >= start && end <= nowMonths + 1)
                intervals.push([start, end + 1]);
        }
    }
    if (intervals.length === 0)
        return null;
    intervals.sort((a, b) => a[0] - b[0]);
    let total = 0;
    let [currentStart, currentEnd] = intervals[0];
    for (const [start, end] of intervals.slice(1)) {
        if (start <= currentEnd) {
            currentEnd = Math.max(currentEnd, end);
        }
        else {
            total += currentEnd - currentStart;
            [currentStart, currentEnd] = [start, end];
        }
    }
    total += currentEnd - currentStart;
    const years = Math.round((total / 12) * 10) / 10;
    return years > 0 && years <= 50 ? years : null;
}
