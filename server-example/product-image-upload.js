const path = require("path");
const multer = require("multer");

const PRODUCT_IMAGE_LIMIT = 5 * 1024 * 1024;
const PRODUCT_IMAGE_TYPES = new Map([
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".png", "image/png"],
  [".webp", "image/webp"]
]);
const INVALID_IMAGE_MESSAGE = "Only JPG, JPEG, PNG, and WebP images are allowed.";

function getImageMimeType(buffer) {
  if (!Buffer.isBuffer(buffer)) return null;
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
    return "image/png";
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return "image/jpeg";
  }
  if (buffer.length >= 12 &&
    buffer.toString("ascii", 0, 4) === "RIFF" &&
    buffer.toString("ascii", 8, 12) === "WEBP") {
    return "image/webp";
  }
  return null;
}

function isAllowedProductImage(file) {
  const expectedMimeType = PRODUCT_IMAGE_TYPES.get(path.extname(file.originalname || "").toLowerCase());
  return Boolean(expectedMimeType && file.mimetype === expectedMimeType);
}

function registerProductImageUpload(app, { requireAdminAuth, cloudinary, cloudinaryConfigured }) {
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: PRODUCT_IMAGE_LIMIT, files: 1, fields: 0, parts: 1 },
    fileFilter: (_req, file, callback) => {
      if (!isAllowedProductImage(file)) return callback(new Error(INVALID_IMAGE_MESSAGE));
      callback(null, true);
    }
  });

  app.post("/api/admin/uploads/product-image", requireAdminAuth, (req, res) => {
    if (!cloudinaryConfigured) {
      return res.status(503).json({ error: "Cloudinary image storage is not configured on the server." });
    }

    upload.single("image")(req, res, async error => {
      if (error) {
        if (error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE") {
          return res.status(413).json({ error: "Image is too large. The maximum size is 5 MB." });
        }
        if (error.message === INVALID_IMAGE_MESSAGE) {
          return res.status(400).json({ error: INVALID_IMAGE_MESSAGE });
        }
        console.error("Product image request could not be parsed:", error.code || error.name);
        return res.status(400).json({ error: "Could not read the product image." });
      }

      if (!req.file) {
        return res.status(400).json({ error: "A JPG, JPEG, PNG, or WebP product image is required." });
      }
      if (getImageMimeType(req.file.buffer) !== req.file.mimetype) {
        return res.status(400).json({ error: INVALID_IMAGE_MESSAGE });
      }

      try {
        const result = await new Promise((resolve, reject) => {
          const stream = cloudinary.uploader.upload_stream({
            folder: "krisin-clothing/products",
            resource_type: "image",
            allowed_formats: ["jpg", "jpeg", "png", "webp"],
            use_filename: false,
            unique_filename: true,
            overwrite: false
          }, (uploadError, uploadResult) => {
            if (uploadError) reject(uploadError);
            else resolve(uploadResult);
          });
          stream.on("error", reject);
          stream.end(req.file.buffer);
        });

        if (!result || typeof result.secure_url !== "string" || !/^https:\/\//i.test(result.secure_url)) {
          console.error("Cloudinary product image upload returned no secure HTTPS URL.");
          return res.status(502).json({ error: "Could not store the product image. Please try again." });
        }
        return res.status(201).json({ image_url: result.secure_url });
      } catch (uploadError) {
        console.error("Cloudinary product image upload failed:", uploadError.http_code || uploadError.name);
        return res.status(502).json({ error: "Could not store the product image. Please try again." });
      }
    });
  });
}

module.exports = {
  getImageMimeType,
  isAllowedProductImage,
  registerProductImageUpload
};
