import { spawn } from 'node:child_process';

/**
 * Abre una URL en el navegador predeterminado.
 *
 * Es best-effort y nunca falla el comando que la llama: si no hay navegador
 * (contenedor, servicio, CI) solo se avisa y se sigue. Por eso devuelve una
 * promesa que resuelve siempre.
 */
export function openBrowser(url, { platform = process.platform, log = console.warn } = {}) {
  const [command, args] = openerFor(url, platform);
  if (!command) {
    log(`No se pudo abrir el navegador automaticamente: ${url}`);
    return Promise.resolve(false);
  }
  return new Promise((resolve) => {
    try {
      const child = spawn(command, args, {
        // Sin shell: una URL con query (&, ?) no debe pasar por cmd.
        shell: false,
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      });
      child.once('error', (error) => {
        log(`No se pudo abrir el navegador (${error.message}). Entra a ${url}`);
        resolve(false);
      });
      child.unref();
      resolve(true);
    } catch (error) {
      log(`No se pudo abrir el navegador (${error.message}). Entra a ${url}`);
      resolve(false);
    }
  });
}

/** El comando nativo de cada plataforma; `rundll32` evita el shell en Windows. */
export function openerFor(url, platform = process.platform) {
  if (platform === 'win32') return ['rundll32.exe', ['url.dll,FileProtocolHandler', url]];
  if (platform === 'darwin') return ['open', [url]];
  // Termux (Android) trae `termux-open-url` en termux-tools: abre el navegador del sistema.
  if (platform === 'android') return ['termux-open-url', [url]];
  return ['xdg-open', [url]];
}