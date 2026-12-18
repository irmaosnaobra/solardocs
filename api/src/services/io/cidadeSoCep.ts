// A "cidade" que o cliente digitou pode ser só um CEP (77455000, 77455-000). Puro, sem banco.

/** CEP completo (8 dígitos, com ou sem traço) no lugar da cidade. */
export const ehCepNoLugarDaCidade = (txt: unknown): boolean => /^\s*\d{5}-?\d{3}\s*$/.test(String(txt ?? ''));

/** Só dígitos e traço (CEP, número solto): não é nome de cidade e não entra na frase dita ao cliente. */
export const ehSoNumeroNoLugarDaCidade = (txt: unknown): boolean => /^\s*\d[\d\s-]*$/.test(String(txt ?? ''));
