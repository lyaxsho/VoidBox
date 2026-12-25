interface Person { first_name?: string; last_name?: string; email?: string }

export const personName = (p: Person) => `${p.first_name ?? ''} ${p.last_name ?? ''}`.trim() || 'Your account';
/** Shown where there is no picture: "AR", or the first letter of the address. */
export const initials = (p: Person) => ((p.first_name?.[0] ?? '') + (p.last_name?.[0] ?? '')).toUpperCase() || (p.email?.[0] ?? '?').toUpperCase();
