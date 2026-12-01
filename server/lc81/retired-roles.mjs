// LC9 TWI has instructors and internal trainers, not onboarding mentors.
// Match the retired canonical codes and exact legacy aliases only. Never
// silently convert a legacy role to an instructor or widen its permissions.
const key=v=>String(v??'').normalize('NFKC').toLocaleLowerCase('ru-RU').replaceAll('ё','е').trim().replaceAll('-','_');
const retired=new Set(['lc81_twi_mentor','mentor','twi_mentor','наставник','lc81_twi_internship_mentor','internship_mentor','наставник стажировки','наставник программы стажировки']);
export function retiredTwiRole(role){return !!role&&[role.code,role.name].some(v=>retired.has(key(v)))}
