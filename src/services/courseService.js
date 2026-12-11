import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export function loadCourses(coursesPath = resolve(process.cwd(), 'data', 'courses.json')) {
  return JSON.parse(readFileSync(coursesPath, 'utf8'));
}

export function findCourses(coursesData, query = '') {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return coursesData.courses;

  const matches = coursesData.courses.filter((course) => {
    const haystack = [
      course.id,
      course.name,
      course.format,
      ...course.highlights,
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(q);
  });

  return matches.length > 0 ? matches : coursesData.courses;
}
