const { app, nativeImage } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
app.setPath('userData', path.join(root, '.cache', 'icon-render'));

app.whenReady().then(() => {
  const rendered = nativeImage.createFromPath(path.join(root, 'ui', 'logo.png'));
  if (rendered.isEmpty()) throw new Error('无法读取 Logo 原图。');
  fs.writeFileSync(path.join(root, 'ui', 'icon.png'), rendered.resize({ width: 256, height: 256, quality: 'best' }).toPNG());
  const sizes = [16, 24, 32, 48, 64, 128, 256];
  const images = sizes.map(size => rendered.resize({ width: size, height: size, quality: 'best' }).toPNG());
  const header = Buffer.alloc(6 + sizes.length * 16);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(sizes.length, 4);
  let offset = header.length;
  images.forEach((image, index) => {
    const entry = 6 + index * 16;
    header[entry] = sizes[index] % 256;
    header[entry + 1] = sizes[index] % 256;
    header.writeUInt16LE(1, entry + 4);
    header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(image.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += image.length;
  });
  fs.writeFileSync(path.join(root, 'ui', 'icon.ico'), Buffer.concat([header, ...images]));
  console.log('外包AI面试助手 PNG and Windows icons generated.');
  app.quit();
}).catch(error => {
  console.error(error.message);
  app.exit(1);
});
