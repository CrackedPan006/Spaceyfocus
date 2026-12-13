import sharp from "sharp";
import fs from "fs";

const dir = "public/backgrounds";
fs.mkdirSync(`${dir}/thumbs`, { recursive: true });

for (const f of fs.readdirSync(dir).filter((f) => /\.jpe?g$/i.test(f))) {
  await sharp(`${dir}/${f}`)
    .resize(200, 200, { fit: "cover" })
    .jpeg({ quality: 70 })
    .toFile(`${dir}/thumbs/${f}`);
}
console.log("done");