# Krisin Clothing — Website

A complete, production-grade e-commerce application for Krisin Clothing: home, shop with filters/sort,
product detail pages with variant switching and inventory checks, collections showcase, bag/cart, customer authentication, checkout with Razorpay and Cash on Delivery, about, contact, and store admin panel with backend session persistence.

## Running the Application

### 1. Start the Backend Server (Express + SQLite + Auth API)
```bash
cd server-example
npm install
npm start
```
*(Or use `nodemon server.js` for development with automatic restarts)*

The backend server runs on `http://localhost:4000`.
Since Express serves the frontend files from the parent directory, you can open:
**`http://localhost:4000`** directly in your browser.

*(If you run a separate frontend static server such as `npx http-server . -p 8000`, the frontend automatically communicates with the backend via CORS at `http://localhost:4000`)*.

### Cloudinary image storage

Custom design uploads are stored in the `krisin-clothing/designs` folder.
Administrators can upload product images from the Add/Edit Product form; these
are stored in `krisin-clothing/products` and their Cloudinary HTTPS URLs are
saved in the existing PostgreSQL `products.images` field. Product uploads are
limited to 5 MB and require administrator authentication. Both upload flows use
in-memory file handling; image binaries are not stored in PostgreSQL or on the
Render filesystem. Configure
`CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, and `CLOUDINARY_API_SECRET` only
on the backend/Render service. The custom-design endpoint accepts files up to
10 MB; product images accept JPG, JPEG, PNG, and WebP files up to 5 MB.

---

## Features & Implementation Overview

### 1. Product Colour Selection & Variant Handling
- **Variant-Specific Photography**: Every product colour in `js/data.js` links to its exact high-resolution photograph.
- **Dynamic Swatch & Image Switching**: In `product.html`, clicking any colour swatch updates the active colour label, applies an active ring highlight, and updates the gallery image and thumbnails.
- **Variant-Specific Stock Availability**:
  - Size availability is validated per color variant (e.g. `XL` disabled and crossed out in Off-White).
  - Switching colours automatically adjusts to an in-stock size if the previously selected size is sold out in the newly selected color.
  - Quantity selectors prevent exceeding variant stock levels.
  - Sold-out variants disable Add to Cart and Buy Now buttons.
- **Cart Image Fidelity**: `STORE.addToCart` preserves the variant colour image, ensuring the bag drawer, cart page, and checkout summary show the chosen colour.

### 2. Navbar & Navigation
- **Shop**: `shop.html` displays all available products with category chips, sorting, and size/color/price filters.
- **New Arrivals**: `shop.html?filter=new` displays only products marked `isNew: true`.
- **Collections**:
  - `collections.html` showcases curated brand edits (*The Everyday Collection*, *Monochrome Essentials*, *Fall 2026 Lookbook*, and *Accessories & Accents*) with editorial descriptions and product cards.
  - `shop.html?collection=<id>` filters directly by collection.
- Responsive mobile menu drawer with complete navigation links.

### 3. Customer Authentication & Registration
- **Visible Navbar Options**: Navbar displays **Sign In** and **Sign Up** buttons for guests, and an account pill with customer name, bag link, and **Sign Out** for authenticated customers.
- **Dedicated Pages**: `login.html` and `register.html` designed matching the brand's luxury typography (`Fraunces` + `Work Sans`) and color tokens.
- **Backend & Database**:
  - Authentication powered by `bcryptjs` for secure password hashing and `jsonwebtoken` (JWT) for standard signed tokens.
  - SQLite database (`krisin.db`) persists users, account status (`active` vs `disabled`), and order history.
- **Validation**: Full client and server-side checks for email syntax, 10-digit mobile number, password length (min 6 characters), and matching password confirmation.

### 4. Login Required Before Purchasing
- **Guest Browsing**: Customers can browse, view details, select colours/sizes, and add products to the bag without logging in.
- **Checkout Guard**: Clicking **Buy Now** or proceeding to checkout redirects unauthenticated visitors to `login.html?redirect=checkout`.
- **Cart Preservation**: All selected items, colours, sizes, and quantities remain preserved in local storage.
- **Seamless Return**: After logging in or registering, customers return directly to `checkout.html` with their pre-filled customer details and full bag intact.
- **Backend Order Synchronization**: Authenticated orders are validated and saved in the SQLite `orders` table.

### 5. Admin Access & Session Persistence
- **Hiding Admin Links**: Admin link is removed from regular customer footers.
- **Session Persistence**: Admin login at `/admin/login.html` uses JWT tokens verified via `/api/admin/verify`. **Refreshing or reloading `admin/dashboard.html` does NOT log out the administrator.**
- **Admin Logout**: Clicking "Sign out" (`#a-logout-btn`) clears the session token and redirects to login.
- **Customer Access Toggle**: Admin dashboard customer toggle ("Allowed" / "Blocked") synchronizes with the backend database. Disabled accounts are prevented from logging in or purchasing.


- **Sample Customer:** Register a new customer via the **Sign Up** button on the store.

## Product reviews

The active PostgreSQL backend exposes approved product reviews at
`GET /api/products/:id/reviews`. Guests can submit unverified reviews through
`POST /api/reviews` without signing in, using an anonymous browser identity;
signed-in customers can also submit unverified reviews. A valid paid-order
claim is optional for ordinary reviews. Only a valid claim for a paid order
containing the product establishes Verified Purchase status and attaches the
purchased variants. Checkout creates a high-entropy per-order claim; the
backend stores only its SHA-256 hash after verifying payment. Reviews remain
pending until an administrator moderates them in the Reviews tab.
`POST /api/reviews/:id/helpful` and `POST /api/reviews/:id/reports` support
signed-in customers, anonymous guest browser keys, and valid paid-order
claims; neither action requires customer registration or a purchase. The
database enforces one helpful vote and one report per actor identity per
review. Anonymous browser identity can be reset by clearing browser storage
and is not strong anti-abuse protection. Admin moderation is available at
`GET /api/admin/reviews` and `PATCH /api/admin/reviews/:id/status`; those
endpoints use the existing admin JWT authorization.

Before deploying the review-enabled backend, have an authorized operator
review and apply `server-example/migrations/20261204_product_reviews.sql` to
the intended PostgreSQL database. The application does not run this migration
automatically. Focused offline tests can be run with
`cd server-example && node --test test/review-utils.test.js test/review-routes.test.js`.
