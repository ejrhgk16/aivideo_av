import * as SecureStore from 'expo-secure-store';

const key = 'analytics.installId';

export const readInstallId = () => SecureStore.getItem(key);
export const writeInstallId = (value: string) => SecureStore.setItem(key, value);
