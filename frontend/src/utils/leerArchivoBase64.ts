import { Platform } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';

/**
 * Lee un archivo elegido con el selector de documentos y lo devuelve en base64.
 * En web `expo-file-system` no tiene readAsStringAsync (truena con "is not available on web"),
 * así que ahí se lee el blob con fetch; en Android/iOS se usa el sistema de archivos.
 */
export async function leerArchivoBase64(uri: string): Promise<string> {
  if (Platform.OS === 'web') {
    const blob = await (await fetch(uri)).blob();
    const buf = new Uint8Array(await blob.arrayBuffer());
    let bin = '';
    const trozo = 0x8000; // por partes para no desbordar la pila con archivos grandes
    for (let i = 0; i < buf.length; i += trozo) {
      bin += String.fromCharCode(...buf.subarray(i, i + trozo));
    }
    return btoa(bin);
  }
  return FileSystem.readAsStringAsync(uri, { encoding: 'base64' });
}
