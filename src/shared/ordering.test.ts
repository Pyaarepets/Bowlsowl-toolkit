import { describe, expect, it } from 'vitest';
import { buildUpiUri, isValidVpa, matchCustomers } from './ordering';

const c = (phone: string, name: string | undefined, visits: number, lastVisit = 0) => ({ phone, name, visits, lastVisit });
const list = [
  c('9876543210', 'Avinash Pandey', 12, 5),
  c('9123456780', 'Avinash Kumar', 3, 9),
  c('9988776655', 'Ravi Avinashi', 20, 1),
  c('9000011111', 'Priya', 1, 2),
  c('9555512345', undefined, 7, 3),
];

describe('counter customer search', () => {
  it('finds everyone named Avinash, regulars first', () => {
    expect(matchCustomers(list, 'avinash').map((x) => x.phone)).toEqual(['9876543210', '9123456780', '9988776655']);
  });
  it('matches the start of any word, case-insensitive, and several words', () => {
    expect(matchCustomers(list, 'PAND').map((x) => x.name)).toEqual(['Avinash Pandey']);
    expect(matchCustomers(list, 'avi kum').map((x) => x.name)).toEqual(['Avinash Kumar']);
    expect(matchCustomers(list, 'nash')).toEqual([]);
  });
  it('matches digits anywhere in the number, start of number first', () => {
    expect(matchCustomers(list, '98').length).toBe(0); // too short
    expect(matchCustomers(list, '987').map((x) => x.phone)).toEqual(['9876543210']);
    expect(matchCustomers(list, '12345').map((x) => x.phone)).toEqual(['9555512345', '9123456780']);
    expect(matchCustomers(list, '+91 98765 43210').map((x) => x.phone)).toEqual(['9876543210']);
  });
  it('finds customers without a saved name by number', () => {
    expect(matchCustomers(list, '95555').map((x) => x.phone)).toEqual(['9555512345']);
  });
  it('limits the list and ignores empty or one-letter searches', () => {
    expect(matchCustomers(list, '')).toEqual([]);
    expect(matchCustomers(list, 'a')).toEqual([]);
    expect(matchCustomers(list, '9', 2)).toEqual([]);
    expect(matchCustomers(list, '900', 1).length).toBe(1);
  });
});

describe('BharatPe business UPI ID', () => {
  const vpa = 'BHARATPE2D0D0P9K5W22344@unitype';
  it('is accepted in Settings', () => expect(isValidVpa(vpa)).toBe(true));
  it('goes into the payment QR with the order amount filled in', () => {
    expect(buildUpiUri({ upiId: vpa, payeeName: 'Bowl Sowl', amount: '198.00', note: 'Bowl Sowl BS-12' })).toBe(
      'upi://pay?pa=BHARATPE2D0D0P9K5W22344@unitype&pn=Bowl%20Sowl&am=198.00&cu=INR&tn=Bowl%20Sowl%20BS-12',
    );
  });
});
