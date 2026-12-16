/**
 * COPIAR UNA IMAGEN para pegarla con Ctrl+V. La promesa va DENTRO del
 * ClipboardItem: así el navegador cuenta el clic aunque la imagen tarde en
 * armarse. Si el navegador no deja copiar imágenes, se descarga el archivo.
 * `png`: el Blob PNG o la promesa de uno. Devuelve 'copiada' o 'descargada'.
 */
export async function copiarImagen(png, nombreArchivo) {
  if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
      return 'copiada';
    } catch { /* sin permiso o sin soporte: se descarga */ }
  }
  const url = URL.createObjectURL(await png);
  const a = document.createElement('a');
  a.href = url;
  a.download = nombreArchivo;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return 'descargada';
}

/** Una foto (WebP, JPG) pasada a PNG: es lo único que el portapapeles acepta. */
export async function fotoAPng(src) {
  const img = new Image();
  img.src = src;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  c.getContext('2d').drawImage(img, 0, 0);
  return new Promise((ok, mal) => c.toBlob((b) => (b ? ok(b) : mal(new Error('No se pudo armar la imagen.'))), 'image/png'));
}
