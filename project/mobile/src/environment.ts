import { isNative } from './model';

export const embedded = !isNative && window.parent !== window && new URLSearchParams(location.search).get('embed') === '1';
