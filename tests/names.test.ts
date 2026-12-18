import { expect, it } from 'vitest';
import { printName, uniqueNames } from '../src/names';

it('names prints after the original', () => {
  expect(printName('IMG_1.2.HEIC')).toBe('IMG_1.2-4x6.jpg');
  expect(printName('.jpg')).toBe('photo-4x6.jpg');
});

it('keeps every name in a ZIP different', () => {
  expect(uniqueNames(['a.jpg', 'A.jpg', 'a.jpg', 'a (2).jpg', 'b.jpg'])).toEqual([
    'a.jpg', 'A (2).jpg', 'a (3).jpg', 'a (2) (2).jpg', 'b.jpg',
  ]);
});
