// Décode les images du service hors du fil principal, pour ne pas figer un geste. Fichier lancé comme Worker.
onmessage = async ({ data: { id, blob, canaux } }) => {
  try {
    // Les pixels sont des niveaux, pas des couleurs : aucune conversion.
    const image = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    const { width, height } = image;
    const ctx = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
    ctx.drawImage(image, 0, 0);
    image.close();
    const { data } = ctx.getImageData(0, 0, width, height);
    const pixels = new Uint8Array(width * height * canaux);
    for (let k = 0, n = 0; n < pixels.length; k += 4) for (let c = 0; c < canaux; c++) pixels[n++] = data[k + c];
    postMessage({ id, image: { pixels, canaux } }, [pixels.buffer]);
  } catch (erreur) {
    postMessage({ id, erreur: erreur.message });
  }
};
