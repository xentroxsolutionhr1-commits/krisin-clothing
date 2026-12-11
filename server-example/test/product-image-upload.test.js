const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const { registerProductImageUpload, getImageMimeType } = require("../product-image-upload");

const imageFixtures = [
  {
    name: "shirt.jpg",
    type: "image/jpeg",
    bytes: Buffer.from([0xff, 0xd8, 0xff, 0xe0])
  },
  {
    name: "shirt.png",
    type: "image/png",
    bytes: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  },
  {
    name: "shirt.webp",
    type: "image/webp",
    bytes: Buffer.from("RIFF0000WEBP", "ascii")
  }
];

function createCloudinaryMock({ fail = false } = {}) {
  const calls = [];
  return {
    calls,
    uploader: {
      upload_stream(options, callback) {
        return {
          on() { return this; },
          end(buffer) {
            calls.push({ options, buffer });
            if (fail) callback(new Error("private provider details"));
            else callback(null, { secure_url: "https://res.cloudinary.com/test/products/image.jpg" });
          }
        };
      }
    }
  };
}

async function startUploadServer(t, options = {}) {
  const app = express();
  const cloudinary = options.cloudinary || createCloudinaryMock();
  registerProductImageUpload(app, {
    requireAdminAuth(req, res, next) {
      if (req.headers.authorization === "Bearer admin-test-token") return next();
      return res.status(401).json({ error: "Admin authentication required." });
    },
    cloudinary,
    cloudinaryConfigured: options.cloudinaryConfigured !== false
  });
  const server = app.listen(0);
  await new Promise(resolve => server.once("listening", resolve));
  t.after(() => new Promise((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve());
  }));
  return { server, cloudinary };
}

async function upload(server, { name, type, bytes }, token = "admin-test-token") {
  const form = new FormData();
  form.append("image", new Blob([bytes], { type }), name);
  const address = server.address();
  return fetch(`http://127.0.0.1:${address.port}/api/admin/uploads/product-image`, {
    method: "POST",
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: form
  });
}

test("product upload recognizes JPG, PNG and WebP content signatures", () => {
  for (const fixture of imageFixtures) {
    assert.equal(getImageMimeType(fixture.bytes), fixture.type);
  }
  assert.equal(getImageMimeType(Buffer.from("not an image")), null);
});

test("authorized product image uploads use the product folder and return Cloudinary secure_url", async t => {
  const { server, cloudinary } = await startUploadServer(t);
  for (const fixture of imageFixtures) {
    const response = await upload(server, fixture);
    assert.equal(response.status, 201);
    assert.deepEqual(await response.json(), {
      image_url: "https://res.cloudinary.com/test/products/image.jpg"
    });
  }
  assert.equal(cloudinary.calls.length, 3);
  assert.equal(cloudinary.calls[0].options.folder, "krisin-clothing/products");
  assert.equal(cloudinary.calls[0].options.resource_type, "image");
});

test("product image upload rejects unauthenticated, spoofed, unsupported and oversized files", async t => {
  const { server, cloudinary } = await startUploadServer(t);
  const unauthorized = await upload(server, imageFixtures[0], "");
  assert.equal(unauthorized.status, 401);

  const spoofed = await upload(server, {
    name: "shirt.png",
    type: "image/png",
    bytes: Buffer.from("GIF89a")
  });
  assert.equal(spoofed.status, 400);

  const unsupported = await upload(server, {
    name: "shirt.gif",
    type: "image/gif",
    bytes: Buffer.from("GIF89a")
  });
  assert.equal(unsupported.status, 400);

  const oversized = await upload(server, {
    name: "shirt.jpg",
    type: "image/jpeg",
    bytes: Buffer.alloc(5 * 1024 * 1024 + 1, 0xff)
  });
  assert.equal(oversized.status, 413);
  assert.equal(cloudinary.calls.length, 0);
});

test("product image upload reports unavailable Cloudinary and hides provider errors", async t => {
  const unconfigured = await startUploadServer(t, { cloudinaryConfigured: false });
  const unavailableResponse = await upload(unconfigured.server, imageFixtures[0]);
  assert.equal(unavailableResponse.status, 503);

  const failingCloudinary = createCloudinaryMock({ fail: true });
  const configured = await startUploadServer(t, { cloudinary: failingCloudinary });
  const failureResponse = await upload(configured.server, imageFixtures[0]);
  assert.equal(failureResponse.status, 502);
  assert.deepEqual(await failureResponse.json(), {
    error: "Could not store the product image. Please try again."
  });
});
