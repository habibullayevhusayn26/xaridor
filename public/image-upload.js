/* Rasmni yuborishdan oldin brauzerda kichraytiradi: sayt tez ochiladi, baza va server xotirasi tejaladi. */
async function prepareImage(file, maxSide) {
  let result = file;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    const encode = type => new Promise(resolve => canvas.toBlob(resolve, type, 0.82));
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    let blob = await encode("image/webp");
    if (blob?.type !== "image/webp") {
      // Ba'zi brauzerlar WebP yarata olmaydi; JPEG shaffoflikni bilmagani uchun fon oq qilinadi
      context.globalCompositeOperation = "destination-over";
      context.fillStyle = "#fff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      blob = await encode("image/jpeg");
    }
    bitmap.close();
    if (blob && blob.size < file.size) result = blob;
  } catch (error) {
    console.warn("Rasm kichraytirilmadi, asl holida yuboriladi:", error);
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error("Rasmni o'qib bo'lmadi."));
    reader.readAsDataURL(result);
  });
}
