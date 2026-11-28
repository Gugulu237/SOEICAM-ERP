import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import path from 'node:path';

const formats = {'image/jpeg':'jpeg','image/png':'png','image/webp':'webp'};
const invalid = () => Object.assign(Error('Choose a readable JPEG, PNG or WebP photo of the sales slip, up to 20 MB.'),{status:400});
const pngSignature = Buffer.from([137,80,78,71,13,10,26,10]);
function matchesFormat(bytes, type) {
  if (type === 'image/png') return bytes.subarray(0,8).equals(pngSignature);
  if (type === 'image/jpeg') return bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  return bytes.length >= 12 && bytes.toString('ascii',0,4) === 'RIFF' && bytes.toString('ascii',8,12) === 'WEBP';
}

// Load the native decoder only in the upload/legacy adoption path. Leave
// its platform-specific binary in node_modules for server and offline workers.
const requireNative = createRequire(path.join(process.cwd(),'package.json'));
export async function salesSlipImage(bytes, declaredType) {
  if (!(bytes instanceof Uint8Array) || !bytes.byteLength || bytes.byteLength > 20 * 1024 * 1024 || !Object.hasOwn(formats,declaredType)) throw invalid();
  const input = Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  if (!matchesFormat(input,declaredType)) throw invalid();
  const sharp = requireNative('sharp');
  try {
    const img = sharp(input,{limitInputPixels:60_000_000,failOn:'warning'});
    const meta = await img.metadata();
    if (meta.format !== formats[declaredType] || !meta.width || !meta.height || (meta.pages || 1) !== 1) throw invalid();
    // Decode the image so a forged MIME type, a header-only file or a corrupt
    // stream cannot become sale evidence. The private object retains the original
    // image bytes and resolution, including fine print on a long receipt.
    await img.resize({width:512,height:512,fit:'inside',withoutEnlargement:true}).raw().toBuffer();
  } catch { throw invalid(); }
  return createHash('sha256').update(bytes).digest('hex');
}
