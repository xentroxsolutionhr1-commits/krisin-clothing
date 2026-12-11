/* =========================================================
   KRISIN CLOTHING — shared front-end logic
   Cart & wishlist persist in localStorage (client-only demo;
   a production build would sync this through the store API).
   ========================================================= */

const STORE = {
  guestCartKey: "mc_cart_guest",
  wishKey: "mc_wishlist",

  getCartKey() {
    const customer = typeof AUTH !== "undefined" && AUTH.getCustomer
      ? AUTH.getCustomer()
      : null;
    const userId = customer && customer.id != null ? String(customer.id).trim() : "";
    return userId ? `mc_cart_user_${encodeURIComponent(userId)}` : this.guestCartKey;
  },
  getCart() {
    try { return JSON.parse(localStorage.getItem(this.getCartKey())) || []; }
    catch (e) { return []; }
  },
  saveCart(cart) {
    localStorage.setItem(this.getCartKey(), JSON.stringify(cart));
    updateHeaderCounts();
  },
  addToCart(productId, color, size, qty = 1, customData = null) {
    const cart = this.getCart();
    if (customData) {
      const existing = cart.find(i => 
        i.productId === productId && 
        i.color === color && 
        i.size === size && 
        i.is_customized && 
        i.custom_image_url === customData.custom_image_url &&
        (i.customer_message || '') === (customData.customer_message || '')
      );
      if (existing) {
        existing.qty += qty;
      } else {
        cart.push({
          productId,
          name: customData.name || "",
          price: Number(customData.price || 0),
          color,
          size,
          qty,
          is_customized: true,
          custom_image_url: customData.custom_image_url,
          printing_fee: Number(customData.printing_fee || 200),
          customer_message: customData.customer_message || "",
          custom_details: customData.custom_details || null
        });
      }
    } else {
      const existing = cart.find(i => !i.is_customized && i.productId === productId && i.color === color && i.size === size);
      if (existing) existing.qty += qty;
      else cart.push({ productId, color, size, qty });
    }
    this.saveCart(cart);
  },
  removeFromCart(index) {
    const cart = this.getCart();
    cart.splice(index, 1);
    this.saveCart(cart);
  },
  setQty(index, qty) {
    const cart = this.getCart();
    if (!cart[index]) return;
    cart[index].qty = Math.max(1, qty);
    this.saveCart(cart);
  },
  cartCount() {
    return this.getCart().reduce((sum, i) => sum + i.qty, 0);
  },
  cartTotal() {
    return this.getCart().reduce((sum, i) => {
      const p = getProduct(i.productId);
      const price = p ? Number(p.price || 0) : Number(i.price || 0);
      if (!price) return sum;
      const printFee = i.is_customized ? Number(i.printing_fee || 200) : 0;
      return sum + (price + printFee) * i.qty;
    }, 0);
  },

  getWishlist() {
    try { return JSON.parse(localStorage.getItem(this.wishKey)) || []; }
    catch (e) { return []; }
  },
  toggleWishlist(productId) {
    let wish = this.getWishlist();
    if (wish.includes(productId)) wish = wish.filter(id => id !== productId);
    else wish.push(productId);
    localStorage.setItem(this.wishKey, JSON.stringify(wish));
    updateHeaderCounts();
    return wish.includes(productId);
  },
  isWishlisted(productId) {
    return this.getWishlist().includes(productId);
  }
};

/* ---------- Header counts ---------- */
function updateHeaderCounts() {
  document.querySelectorAll("[data-cart-count]").forEach(el => {
    const n = STORE.cartCount();
    el.textContent = n;
    el.classList.toggle("hidden", n === 0);
  });
  document.querySelectorAll("[data-wish-count]").forEach(el => {
    const n = STORE.getWishlist().length;
    el.textContent = n;
    el.classList.toggle("hidden", n === 0);
  });
}

window.addEventListener("customer-session-changed", updateHeaderCounts);

/* ---------- Toast ---------- */
let toastTimer;
function showToast(message) {
  let toast = document.querySelector(".toast");
  if (!toast) {
    toast = document.createElement("div");
    toast.className = "toast";
    document.body.appendChild(toast);
  }
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 2400);
}

function shareButtonHTML(product, className) {
  const escapeAttribute = value => String(value == null ? "" : value).replace(/[&<>"']/g, m => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[m]));
  return `<button type="button" class="${className}" data-share-product="${escapeAttribute(product.id)}" data-share-name="${escapeAttribute(product.name)}" data-share-price="${escapeAttribute(product.price)}" aria-label="Share ${escapeAttribute(product.name)}">
    <svg class="share-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.7 10.7 6.6-4.4m-6.6 7 6.6 4.4"/></svg>
    <span>Share</span>
  </button>`;
}

function productShareUrl(productId) {
  const url = new URL("product.html", window.location.href);
  url.search = new URLSearchParams({ id: String(productId) }).toString();
  return url.href;
}

function openShareOptions(product, url, message) {
  const escapeHtml = value => String(value == null ? "" : value).replace(/[&<>"']/g, m => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[m]));
  const backdrop = document.createElement("div");
  backdrop.className = "share-dialog-backdrop";
  backdrop.innerHTML = `
    <section class="share-dialog" role="dialog" aria-modal="true" aria-labelledby="share-dialog-title">
      <button type="button" class="share-dialog-close" aria-label="Close sharing options">&times;</button>
      <h2 class="heading" id="share-dialog-title">Share this product</h2>
      <p class="sub share-dialog-product">${escapeHtml(product.name)} · ${escapeHtml(formatPrice(product.price))}</p>
      <label class="share-link-label" for="share-product-url">Product link</label>
      <input id="share-product-url" class="share-product-url" type="url" readonly value="${escapeHtml(url)}">
      <div class="share-dialog-actions">
        <button type="button" class="btn btn-primary" data-copy-product-link>Copy link</button>
        <a class="btn btn-outline" href="https://wa.me/?text=${encodeURIComponent(message)}" target="_blank" rel="noopener noreferrer">WhatsApp</a>
      </div>
      <p class="share-dialog-status" role="status" aria-live="polite"></p>
    </section>`;

  const close = () => {
    document.removeEventListener("keydown", onKeyDown);
    backdrop.remove();
  };
  const onKeyDown = event => {
    if (event.key === "Escape") close();
  };
  backdrop.addEventListener("click", event => {
    if (event.target === backdrop || event.target.closest(".share-dialog-close")) close();
  });
  backdrop.querySelector("[data-copy-product-link]").addEventListener("click", async () => {
    const input = backdrop.querySelector(".share-product-url");
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(url);
      } else {
        input.focus();
        input.select();
        if (!document.execCommand("copy")) throw new Error("Clipboard copy was not available.");
      }
      close();
      showToast("Product link copied successfully!");
    } catch (error) {
      const status = backdrop.querySelector(".share-dialog-status");
      status.textContent = "Unable to copy automatically. Select and copy the link above.";
      input.focus();
      input.select();
    }
  });
  document.addEventListener("keydown", onKeyDown);
  document.body.appendChild(backdrop);
  backdrop.querySelector(".share-dialog-close").focus();
}

async function shareProduct(product) {
  const url = productShareUrl(product.id);
  const price = formatPrice(product.price);
  const message = `${product.name} - ${price}\nCheck out this product at Krisin Clothing!\n${url}`;
  if (navigator.share) {
    try {
      await navigator.share({
        title: product.name,
        text: `${product.name} - ${price}\nCheck out this product at Krisin Clothing!`,
        url
      });
      return;
    } catch (error) {
      if (error && error.name === "AbortError") return;
    }
  }
  openShareOptions(product, url, message);
}

window.shareProduct = shareProduct;

document.addEventListener("click", event => {
  const button = event.target.closest("[data-share-product]");
  if (!button) return;
  event.preventDefault();
  event.stopPropagation();
  shareProduct({
    id: button.dataset.shareProduct,
    name: button.dataset.shareName,
    price: button.dataset.sharePrice
  });
});

/* ---------- Product card markup ---------- */
function productCardHTML(p) {
  const wished = STORE.isWishlisted(p.id);
  const tag = p.isNew ? '<span class="stock-tag">New</span>'
    : (p.outOfStock.length === p.sizes.length ? '<span class="stock-tag">Sold out</span>'
      : (p.compareAt ? '<span class="stock-tag sale">Sale</span>' : ""));
  const priceHTML = p.compareAt
    ? `<del>${formatPrice(p.compareAt)}</del><span class="sale-price">${formatPrice(p.price)}</span>`
    : formatPrice(p.price);
  return `
  <div class="product-card" data-product-id="${p.id}">
    <div class="product-media">
      <a class="product-media-link" href="product.html?id=${encodeURIComponent(p.id)}" aria-label="${p.name}">
        ${tag}
        <img class="img-a" src="${p.images[0]}" alt="${p.name}" loading="lazy">
        <img class="img-b" src="${p.images[1] || p.images[0]}" alt="" loading="lazy">
      </a>
      <button class="wish-toggle ${wished ? "active" : ""}" data-wish="${p.id}" aria-label="Toggle wishlist" onclick="event.preventDefault();handleWishClick(this,'${p.id}')">
        <svg viewBox="0 0 24 24"><path d="M12 21s-7.5-4.6-10-9.2C.4 8.4 2 4.5 6 4c2.4-.3 4.2 1 6 3 1.8-2 3.6-3.3 6-3 4 .5 5.6 4.4 4 7.8C19.5 16.4 12 21 12 21z"/></svg>
      </button>
      ${shareButtonHTML(p, "product-share-button")}
    </div>
    <a href="product.html?id=${encodeURIComponent(p.id)}" class="product-info">
      <span class="name">${p.name}</span>
      <span class="price mono-price">${priceHTML}</span>
    </a>
  </div>`;
}

function handleWishClick(btn, id) {
  const active = STORE.toggleWishlist(id);
  btn.classList.toggle("active", active);
  showToast(active ? "Added to wishlist" : "Removed from wishlist");
}

function renderProductGrid(container, products) {
  if (!container) return;
  container.innerHTML = products.map(productCardHTML).join("") ||
    `<p class="sub">No products match these filters.</p>`;
}

/* ---------- Header behavior (scroll + mobile menu + search) ---------- */
function initHeader() {
  const header = document.querySelector(".site-header");
  if (header) {
    const onScroll = () => header.classList.toggle("is-compact", window.scrollY > 40);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
  }

  const toggle = document.querySelector(".menu-toggle");
  const mobileNav = document.querySelector(".mobile-nav");
  if (toggle && mobileNav) {
    let overlay = document.querySelector(".mobile-nav-overlay");
    if (!overlay) {
      overlay = document.createElement("div");
      overlay.className = "mobile-nav-overlay";
      document.body.appendChild(overlay);
    }

    const openDrawer = () => {
      mobileNav.classList.add("open");
      overlay.classList.add("open");
      document.body.style.overflow = "hidden";
    };

    const closeDrawer = () => {
      mobileNav.classList.remove("open");
      overlay.classList.remove("open");
      document.body.style.overflow = "";
    };

    toggle.addEventListener("click", (e) => {
      e.stopPropagation();
      if (mobileNav.classList.contains("open")) {
        closeDrawer();
      } else {
        openDrawer();
      }
    });

    overlay.addEventListener("click", closeDrawer);

    const closeBtn = mobileNav.querySelector(".mobile-nav-close");
    if (closeBtn) closeBtn.addEventListener("click", closeDrawer);

    mobileNav.addEventListener("click", (e) => {
      const link = e.target.closest("a");
      if (link && link.id !== "mobile-signout-btn" && !link.hasAttribute("data-no-close")) {
        closeDrawer();
      }
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && mobileNav.classList.contains("open")) {
        closeDrawer();
      }
    });
  }

  const searchBtn = document.querySelector("[data-search-toggle]");
  const searchBar = document.querySelector(".search-bar");
  if (searchBtn && searchBar) {
    searchBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      searchBar.classList.toggle("open");
      if (searchBar.classList.contains("open")) {
        const input = searchBar.querySelector("input");
        if (input) input.focus();
      }
    });
    document.addEventListener("click", (e) => {
      if (searchBar.classList.contains("open") && !searchBar.contains(e.target) && !searchBtn.contains(e.target)) {
        searchBar.classList.remove("open");
      }
    });
    const searchInput = searchBar.querySelector("input");
    if (searchInput) {
      const urlQ = new URLSearchParams(window.location.search).get("q");
      if (urlQ && !document.getElementById("shop-search") && !document.getElementById("na-search")) {
        searchInput.value = urlQ;
      }

      searchInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          const isLivePage = !!document.getElementById("shop-search") || !!document.getElementById("na-search");
          if (!isLivePage) {
            e.preventDefault();
            const val = searchInput.value.trim();
            window.location.href = val ? `shop.html?q=${encodeURIComponent(val)}` : "shop.html";
          }
        }
      });
    }
  }

  updateHeaderCounts();
  initCartDrawer();
}

/* ---------- Mini cart drawer ---------- */
function initCartDrawer() {
  const overlay = document.querySelector(".drawer-overlay");
  const drawer = document.querySelector(".cart-drawer");
  const openTriggers = document.querySelectorAll("[data-cart-open]");
  const closeTriggers = document.querySelectorAll("[data-cart-close]");
  if (!drawer || !overlay) return;

  function open() { renderDrawer(); drawer.classList.add("open"); overlay.classList.add("open"); document.body.style.overflow = "hidden"; }
  function close() { drawer.classList.remove("open"); overlay.classList.remove("open"); document.body.style.overflow = ""; }

  openTriggers.forEach(el => el.addEventListener("click", (e) => { e.preventDefault(); open(); }));
  closeTriggers.forEach(el => el.addEventListener("click", close));
  overlay.addEventListener("click", close);

  window._openCartDrawer = open;
}

function renderDrawer() {
  const body = document.querySelector(".drawer-body");
  const footTotal = document.querySelector("[data-drawer-total]");
  if (!body) return;
  const cart = STORE.getCart();
  if (cart.length === 0) {
    body.innerHTML = `<div class="empty-state"><p class="sub">Your bag is empty.</p></div>`;
  } else {
    body.innerHTML = cart.map((item, i) => {
      const p = getProduct(item.productId);
      if (!p) return "";
      const printFee = item.is_customized ? Number(item.printing_fee || 200) : 0;
      const lineTotal = (p.price + printFee) * item.qty;
      return `
      <div class="cart-row">
        <img src="${p.images[0]}" alt="${p.name}">
        <div>
          <div class="name">${p.name}</div>
          ${item.is_customized ? `
            <div style="margin:2px 0 3px;"><span style="font-size:10px;font-weight:700;text-transform:uppercase;background:#fef3c7;color:#92400e;padding:2px 6px;border-radius:4px;">Custom Print (+${formatPrice(printFee)})</span></div>
          ` : ''}
          <div class="meta">${item.size ? `Size ${item.size}, ` : ""}qty ${item.qty}</div>
          <button class="cart-remove" onclick="STORE.removeFromCart(${i});renderDrawer();">Remove</button>
        </div>
        <div class="price mono-price">${formatPrice(lineTotal)}</div>
      </div>`;
    }).join("");
  }
  if (footTotal) footTotal.textContent = formatPrice(STORE.cartTotal());
  updateCheckoutButtons();
}

/* ---------- Dynamic checkout button ---------- */
function updateCheckoutButtons() {
  document.querySelectorAll("[data-checkout-btn]").forEach(btn => {
    btn.setAttribute("href", "checkout.html");
  });
}

/* ---------- Hero Carousel ---------- */
function initCarousel() {
  const carousel = document.getElementById('hero-carousel');
  if (!carousel) return;

  const slides = carousel.querySelectorAll('.carousel-slide');
  const dots = carousel.querySelectorAll('.carousel-dot');
  const prevBtn = carousel.querySelector('.carousel-prev');
  const nextBtn = carousel.querySelector('.carousel-next');
  const progressBar = carousel.querySelector('.carousel-progress-bar');

  if (slides.length === 0) return;

  let current = 0;
  let autoplayTimer = null;
  const INTERVAL = 3000;
  let isPaused = false;

  function goTo(index) {
    // Update current index within bounds
    current = (index + slides.length) % slides.length;

    // Update active dot
    dots.forEach(d => d.classList.remove('active'));
    dots[current].classList.add('active');

    // Move the track to show the correct slide
    const track = carousel.querySelector('.carousel-track');
    if (track) {
      track.style.transform = `translateX(${-current * 100}%)`;
    }

    // Update slide active classes for zoom effect
    slides.forEach(s => s.classList.remove('active'));
    slides[current].classList.add('active');

    resetProgress();
  }

  function next() { goTo(current + 1); }
  function prev() { goTo(current - 1); }

  function startAutoplay() {
    // Ensure any previous interval is cleared
    if (autoplayTimer) clearInterval(autoplayTimer);
    autoplayTimer = setInterval(next, INTERVAL);
    // Restart progress bar animation
    if (progressBar) {
      progressBar.classList.remove('animating');
      void progressBar.offsetWidth;
      progressBar.style.animationDuration = `${INTERVAL}ms`;
      progressBar.classList.add('animating');
    }
  }

  function stopAutoplay() {
    if (autoplayTimer) clearInterval(autoplayTimer);
    if (progressBar) progressBar.style.animationPlayState = 'paused';
  }

  function resetProgress() {
    // Called after each manual navigation to sync the interval and progress bar
    stopAutoplay();
    startAutoplay();
  }

  // Event listeners
  if (prevBtn) prevBtn.addEventListener('click', () => { prev(); });
  if (nextBtn) nextBtn.addEventListener('click', () => { next(); });

  dots.forEach(dot => {
    dot.addEventListener('click', () => {
      const idx = parseInt(dot.dataset.slide, 10);
      if (idx !== current) goTo(idx);
    });
  });

  // Pause on hover
  carousel.addEventListener('mouseenter', () => {
    isPaused = true;
    stopAutoplay();
    if (progressBar) progressBar.style.animationPlayState = 'paused';
  });

  carousel.addEventListener('mouseleave', () => {
    isPaused = false;
    if (progressBar) progressBar.style.animationPlayState = 'running';
    startAutoplay();
  });

  // Touch/swipe support
  let touchStartX = 0;
  let touchEndX = 0;
  carousel.addEventListener('touchstart', (e) => {
    touchStartX = e.changedTouches[0].screenX;
  }, { passive: true });
  carousel.addEventListener('touchend', (e) => {
    touchEndX = e.changedTouches[0].screenX;
    const diff = touchStartX - touchEndX;
    if (Math.abs(diff) > 50) {
      diff > 0 ? next() : prev();
    }
  }, { passive: true });

  // Keyboard support
  carousel.setAttribute('tabindex', '0');
  carousel.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft') prev();
    if (e.key === 'ArrowRight') next();
  });

  // Initialize track position
  const track = carousel.querySelector('.carousel-track');
  if (track) {
    track.style.transform = 'translateX(0%)';
  }

  // Start autoplay on load
  startAutoplay();
}

/* ---------- Scroll Reveal Animations ---------- */
function initScrollReveal() {
  const revealElements = document.querySelectorAll('[data-scroll-reveal]');
  const footer = document.querySelector('.site-footer');

  if (!revealElements.length && !footer) return;

  // Respect prefers-reduced-motion
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    revealElements.forEach(el => el.classList.add('revealed'));
    if (footer) footer.classList.add('revealed');
    return;
  }

  const observerOptions = {
    root: null,
    rootMargin: '0px 0px -80px 0px',
    threshold: 0.1
  };

  const observer = new IntersectionObserver((entries) => {
    entries.forEach(entry => {
      if (entry.isIntersecting) {
        entry.target.classList.add('revealed');
        observer.unobserve(entry.target);
      }
    });
  }, observerOptions);

  revealElements.forEach(el => observer.observe(el));

  // Footer
  if (footer) {
    const footerObserver = new IntersectionObserver((entries) => {
      entries.forEach(entry => {
        if (entry.isIntersecting) {
          entry.target.classList.add('revealed');
          footerObserver.unobserve(entry.target);
        }
      });
    }, { root: null, rootMargin: '0px', threshold: 0.05 });

    footerObserver.observe(footer);
  }
}

document.addEventListener("DOMContentLoaded", () => {
  initHeader();
  initCarousel();
  initScrollReveal();
  updateCheckoutButtons();
});
