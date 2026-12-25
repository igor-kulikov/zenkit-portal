import type { Plugin } from "vite";

const POLICY = [
  "default-src 'self'",
  "connect-src 'self' https://base.zenkit.com",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

/**
 * Добавляет политику CSP в собранный `index.html`. В режиме `dev` политики нет: она запретила бы
 * встроенные скрипты и стили, с помощью которых Vite обновляет страницу на лету.
 */
export function cspPlugin(): Plugin {
  return {
    name: "zenkit-portal:csp",
    apply: "build",
    transformIndexHtml: () => [
      {
        tag: "meta",
        attrs: { "http-equiv": "Content-Security-Policy", content: POLICY },
        // Политика действует только на то, что стоит в документе после неё.
        injectTo: "head-prepend",
      },
    ],
  };
}
