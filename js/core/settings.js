import { get, update } from './db.js';
export const DEFAULTS = { id: 'main', admissionDate: null, treatmentDate: null, feverLimit: 38, hospitalPhone: '', autoMinutes: 15, lastBackupAt: null };
// Só se grava o que o utilizador escolheu; os valores por omissão aplicam-se na leitura. Assim, ao restaurar
// num telemóvel novo, um valor por omissão nunca vence uma escolha guardada no backup.
export const rawSettings = () => get('settings', 'main');
export const getSettings = async () => ({ ...DEFAULTS, ...(await rawSettings() || {}) });
export const saveSettings = (patch, opt) => update('settings', 'main', cur => ({ ...(cur || {}), ...patch }), opt);
