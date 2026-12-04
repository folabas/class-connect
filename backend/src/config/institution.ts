/**
 * Institution-specific settings. There is no admin UI (PRD decision 2), so the
 * department list and matric rule live here and change by code + redeploy.
 *
 * Served to the sign-up form by GET /api/institution, so the frontend never
 * hardcodes its own copy.
 */

export interface Department {
    code: string;
    name: string;
}

/**
 * Departments in use for now (owner's list, 2026-12-04). Names can be
 * corrected freely; `code` is what gets stored on each user, so keep codes
 * stable once real users exist.
 */
export const DEPARTMENTS: readonly Department[] = [
    { code: 'CSC', name: 'Computer Science' },
    { code: 'SEN', name: 'Software Engineering' },
    { code: 'CIS', name: 'Computer and Information Science' },
    { code: 'CEE', name: 'Computer and Electronics Engineering' },
    { code: 'CYB', name: 'Cybersecurity' },
    { code: 'CSE', name: 'Computer Science and Economics' },
    { code: 'IFT', name: 'Information Technology' },
    { code: 'IFS', name: 'Information Systems' },
];

const DEPARTMENT_CODES = new Set(DEPARTMENTS.map((d) => d.code));

export function isDepartmentCode(value: string): boolean {
    return DEPARTMENT_CODES.has(value);
}

/**
 * Matric number format, e.g. LCU/UG/23/25792.
 *
 *   LCU      institution (fixed)
 *   UG       programme, 2-4 letters (lenient until confirmed, PRD 1.8)
 *   23       2-digit entry year
 *   25792    serial number, length varies (3-6 digits accepted)
 */
export const MATRIC_PATTERN = /^LCU\/[A-Z]{2,4}\/\d{2}\/\d{3,6}$/;
export const MATRIC_EXAMPLE = 'LCU/UG/23/25792';

/**
 * Canonical form for storage and comparison: trimmed, upper-case, and with
 * stray whitespace around the slashes removed ("lcu / ug/23/ 25792" is a typo,
 * not a different student).
 */
export function normalizeMatric(value: string): string {
    return value.trim().toUpperCase().replace(/\s*\/\s*/g, '/');
}

export function isValidMatric(normalized: string): boolean {
    return MATRIC_PATTERN.test(normalized);
}

const DEPARTMENT_NAMES = new Map(DEPARTMENTS.map((d) => [d.code, d.name]));

/** Full department name for a stored code (exports never show bare codes). */
export function departmentName(code: string): string {
    return DEPARTMENT_NAMES.get(code) ?? code;
}
