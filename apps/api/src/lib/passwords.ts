import bcrypt from 'bcryptjs';

export const PASSWORD_COST = 12;
export const PIN_COST = 10;

export const hashPassword = (pw: string) => bcrypt.hash(pw, PASSWORD_COST);
export const hashPin = (pin: string) => bcrypt.hash(pin, PIN_COST);
export const verifyHash = (plain: string, hash: string) => bcrypt.compare(plain, hash);

// Compared against when the user does not exist, so timing doesn't reveal account existence.
const DUMMY_HASH = bcrypt.hashSync('dummy-password-for-timing', PASSWORD_COST);
export const verifyDummy = (plain: string) => bcrypt.compare(plain, DUMMY_HASH);
