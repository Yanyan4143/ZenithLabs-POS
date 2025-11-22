const PRINT_SERVER_URL = 'http://localhost:4000'; // Change to your PC IP+port if needed

function getSession(){
    try {
        const raw = sessionStorage.getItem('session');
        if (!raw) return null;
        const session = JSON.parse(raw);
        if (!session || !session.role || !session.expiresAt) return null;
        if (Date.now() > session.expiresAt) return null;
        return session;
    } catch {
        return null;
    }
}

let cart = [];
let currentSearchTerm = '';
let currentCategoryFilter = 'all';
let pendingAddItem = null;

document.addEventListener('DOMContentLoaded', async function(){
    const session = getSession();
    if (!session || session.role !== 'cashier') {
        window.location.href = 'index.html';
        return;
    }
    if (typeof syncUnsyncedSalesToSupabase === 'function') {
        try {
            await syncUnsyncedSalesToSupabase();
        } catch (err) {
            console.error('Failed to sync unsynced sales to Supabase', err);
        }
    }
    await loadInventory();
    loadCart();
    await loadSalesHistory();
    setupSalesHistorySelection();

    document.getElementById('expense-form').addEventListener('submit', addExpense);
    document.getElementById('checkout-btn').addEventListener('click', checkout);
    document.getElementById('void-btn').addEventListener('click', voidSelected);
    const amountGivenInput = document.getElementById('amount-given');
    if (amountGivenInput) {
        amountGivenInput.addEventListener('input', updateChangeDisplay);
    }
    const doneShiftBtn = document.getElementById('done-shift-btn');
    if (doneShiftBtn) {
        doneShiftBtn.addEventListener('click', doneShift);
    }
    const inventorySearch = document.getElementById('inventory-search');
    const categoryFilter = document.getElementById('inventory-category-filter');
    if (inventorySearch) {
        inventorySearch.addEventListener('input', handleInventorySearch);
    }
    if (categoryFilter) {
        categoryFilter.addEventListener('change', handleInventoryCategoryChange);
    }

    const proceedBtn = document.getElementById('add-to-cart-proceed-btn');
    if (proceedBtn) {
        proceedBtn.addEventListener('click', handleAddToCartProceed);
    }

    const cashierMenuToggle = document.getElementById('cashierMenuToggle');
    const cashierTabs = document.getElementById('cashierTabs');
    if (cashierMenuToggle && cashierTabs) {
        const applyCashierTabsVisibility = () => {
			const isDesktop = window.matchMedia('(min-width: 768px)').matches;
            if (isDesktop) {
                cashierTabs.classList.remove('cashier-tabs-collapsed');
            } else {
                if (!cashierTabs.classList.contains('cashier-tabs-collapsed')) {
                    cashierTabs.classList.add('cashier-tabs-collapsed');
                }
            }
        };

        applyCashierTabsVisibility();

        window.addEventListener('resize', applyCashierTabsVisibility);

        cashierMenuToggle.addEventListener('click', () => {
			const isDesktop = window.matchMedia('(min-width: 768px)').matches;
            if (!isDesktop) {
                cashierTabs.classList.toggle('cashier-tabs-collapsed');
            }
        });

        cashierTabs.addEventListener('click', (event) => {
            const isDesktop = window.matchMedia('(min-width: 768px)').matches;
            if (isDesktop) return;
            const clicked = event.target.closest('.nav-link');
            if (!clicked) return;
            if (!cashierTabs.classList.contains('cashier-tabs-collapsed')) {
                cashierTabs.classList.add('cashier-tabs-collapsed');
            }
        });
    }

    const mobileCartButton = document.getElementById('mobileCartButton');
    if (mobileCartButton && cashierTabs && window.bootstrap && bootstrap.Tab) {
        const mobileCartTabButton = cashierTabs.querySelector('[data-bs-target="#cart"]');
        mobileCartButton.addEventListener('click', () => {
            const isDesktop = window.matchMedia('(min-width: 768px)').matches;
            if (isDesktop) return;
            if (mobileCartTabButton) {
                const tab = new bootstrap.Tab(mobileCartTabButton);
                tab.show();
            }
        });
    }

    const cartTableBody = document.querySelector('#cart-table tbody');
    if (cartTableBody) {
        cartTableBody.addEventListener('click', (e) => {
            const decBtn = e.target.closest('.cart-qty-decrease');
            const incBtn = e.target.closest('.cart-qty-increase');
            if (!decBtn && !incBtn) return;
            const btn = decBtn || incBtn;
            const indexRaw = btn.getAttribute('data-index');
            const index = indexRaw ? parseInt(indexRaw, 10) : NaN;
            if (isNaN(index)) return;
            const delta = decBtn ? -1 : 1;
            changeCartQuantity(index, delta);
        });
    }

    const voidSaleItemBtn = document.getElementById('void-sale-item-btn');
    const voidSaleItemModalConfirm = document.getElementById('void-sale-item-modal-confirm');
    if (voidSaleItemBtn && voidSaleItemModalConfirm) {
        voidSaleItemBtn.addEventListener('click', openVoidSaleItemModal);
        voidSaleItemModalConfirm.addEventListener('click', confirmVoidSaleItemFromModal);
    }
    if (typeof syncUnsyncedSalesToSupabase === 'function') {
        window.addEventListener('online', () => {
            syncUnsyncedSalesToSupabase().catch(err => {
                console.error('Failed to sync unsynced sales to Supabase on online event', err);
            });
        });
    }
});

window.logout = ()=>{
    try {
        sessionStorage.removeItem('session');
    } catch (err) {
        console.error('Failed to clear session', err);
    }
    window.location.href='index.html';
};

function showCashierNotification(message, type = 'info', duration = 3000){
    const container = document.getElementById('cashier-alert-container');
    if (!container) {
        alert(message);
        return;
    }

    // Quickly fade out any existing alerts when showing a new one
    Array.from(container.children).forEach(existing => {
        existing.classList.add('app-alert-fadeout');
        setTimeout(() => {
            if (existing.parentNode) existing.parentNode.removeChild(existing);
        }, 150);
    });

    const wrapper = document.createElement('div');
    wrapper.className = `app-alert app-alert-${type} mb-2`;
    wrapper.innerHTML = `
        <div class="app-alert-message">${message}</div>
        <button type="button" class="app-alert-close" aria-label="Close">&times;</button>
    `;
    container.appendChild(wrapper);

    const close = () => {
        wrapper.classList.add('app-alert-fadeout');
        setTimeout(() => {
            if (wrapper.parentNode) wrapper.parentNode.removeChild(wrapper);
        }, 150);
    };

    const closeBtn = wrapper.querySelector('.app-alert-close');
    if (closeBtn) {
        closeBtn.addEventListener('click', close);
    }

    if (duration && duration > 0) {
        setTimeout(close, duration);
    }
}

// --- Inventory ---
async function loadInventory(){
    const inventory = await getAllInventory();

    // populate category filter options dynamically from inventory
    const categorySelect = document.getElementById('inventory-category-filter');
    if (categorySelect) {
        const categories = Array.from(new Set(inventory.map(i => i.category).filter(Boolean))).sort();
        const previousValue = categorySelect.value || 'all';
        categorySelect.innerHTML = '<option value="all">All Categories</option>' +
            categories.map(cat => `<option value="${cat}">${cat}</option>`).join('');
        if (previousValue && previousValue !== 'all') {
            categorySelect.value = previousValue;
            if (categorySelect.value !== previousValue) {
                currentCategoryFilter = 'all';
                categorySelect.value = 'all';
            }
        }
    }

    // apply search and category filters
    let filtered = inventory;
    if (currentSearchTerm) {
        const term = currentSearchTerm.toLowerCase();
        filtered = filtered.filter(item =>
            (item.name && item.name.toLowerCase().includes(term)) ||
            (item.category && item.category.toLowerCase().includes(term))
        );
    }
    if (currentCategoryFilter && currentCategoryFilter !== 'all') {
        filtered = filtered.filter(item => item.category === currentCategoryFilter);
    }

    const tbody = document.querySelector('#inventory-table tbody');
    tbody.innerHTML='';
    filtered.forEach(item=>{
        const cartItem = cart.find(c=>c.id===item.id);
        const qtyInCart = cartItem ? cartItem.qty : 0;
        const rawLeft = item.stock - qtyInCart;
        const stockLeft = rawLeft < 0 ? 0 : rawLeft;
        const isOut = stockLeft <= 0;
        const isLow = stockLeft > 0 && stockLeft <= 5;
        const cardStatusClass = isOut ? ' inventory-card-out' : (isLow ? ' inventory-card-low' : '');
        const stockLabel = isOut ? ' (Out of stock)' : (isLow ? ' (Low stock)' : '');
        const stockClass = isOut ? 'inventory-card-stock text-danger' : (isLow ? 'inventory-card-stock text-warning' : 'inventory-card-stock');
        const clickableClass = isOut ? '' : ' inventory-card-clickable';
        const cardOnclick = isOut ? '' : ` onclick="handleInventoryTap(${item.id})"`;
        const buttonHtml = isOut
            ? `<button class="btn btn-secondary btn-sm" disabled>Out of stock</button>`
            : `<button class="btn btn-primary btn-sm">Add to Cart</button>`;

        const row = `<tr>
            <td>
                <div class="inventory-card${cardStatusClass}${clickableClass}" data-item-id="${item.id}"${cardOnclick}>
                    <div class="inventory-card-image">
                        <img src="${item.image||''}" alt="${item.name}">
                    </div>
                    <div class="inventory-card-body">
                        <div class="inventory-card-name">${item.name}</div>
                        <div class="inventory-card-meta">
                            <span class="inventory-card-price">₱${item.price}</span>
                            <span class="${stockClass}">Stock: ${stockLeft}${stockLabel}</span>
                            <span class="inventory-card-category">${item.category}</span>
                        </div>
                    </div>
                    <div class="inventory-card-actions">
                        ${buttonHtml}
                    </div>
                </div>
            </td>
        </tr>`;
        tbody.insertAdjacentHTML('beforeend', row);
    });
}

async function handleInventoryTap(id){
    // On mobile/tablet, make a single tap directly add 1 item to the cart.
    // On desktop, keep the existing modal flow for choosing quantity.
    const mq = (typeof window !== 'undefined' && window.matchMedia)
        ? window.matchMedia('(max-width: 991.98px)')
        : null;
    const isMobileOrTablet = mq ? mq.matches : false;

    if (isMobileOrTablet) {
        const inventory = await getAllInventory();
        const invItem = inventory.find(i => i.id === id);
        if (!invItem) {
            showCashierNotification('Item not found in inventory.', 'danger', 4000);
            return;
        }

        const success = await addToCart(invItem.id, invItem.name, invItem.price, invItem.category, 1);
        if (success) {
            triggerMobileCartAnimationFromItem(id);
        }
    } else {
        openAddToCartPreview(id);
    }
}

function triggerMobileCartAnimationFromItem(id){
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(max-width: 991.98px)');
    if (!mq.matches) return;

    const card = document.querySelector(`.inventory-card[data-item-id="${id}"]`);
    const icon = document.getElementById('mobileCartIcon');
    if (!card || !icon) return;

    const cardRect = card.getBoundingClientRect();
    const iconRect = icon.getBoundingClientRect();

    const flyer = document.createElement('div');
    flyer.className = 'cashier-cart-flyer';
    flyer.style.position = 'fixed';
    flyer.style.width = '20px';
    flyer.style.height = '20px';
    flyer.style.borderRadius = '999px';
    flyer.style.background = '#4f46e5';
    flyer.style.boxShadow = '0 8px 20px rgba(79, 70, 229, 0.5)';
    flyer.style.opacity = '0.9';
    flyer.style.zIndex = '9999';
    flyer.style.left = `${cardRect.left + cardRect.width / 2 - 10}px`;
    flyer.style.top = `${cardRect.top + cardRect.height / 2 - 10}px`;
    flyer.style.transition = 'transform 0.5s ease, left 0.5s ease, top 0.5s ease, opacity 0.5s ease';

    document.body.appendChild(flyer);

    requestAnimationFrame(() => {
        flyer.style.left = `${iconRect.left + iconRect.width / 2 - 10}px`;
        flyer.style.top = `${iconRect.top + iconRect.height / 2 - 10}px`;
        flyer.style.transform = 'scale(0.3)';
        flyer.style.opacity = '0';
    });

    setTimeout(() => {
        if (flyer.parentNode) flyer.parentNode.removeChild(flyer);
    }, 550);
}

function flashInventoryErrorBorder(id){
    const card = document.querySelector(`.inventory-card[data-item-id="${id}"]`);
    if (!card) return;
    card.classList.remove('inventory-card-error');
    // force reflow so the animation can restart
    // eslint-disable-next-line no-unused-expressions
    card.offsetWidth;
    card.classList.add('inventory-card-error');
    setTimeout(() => {
        card.classList.remove('inventory-card-error');
    }, 600);
}

function handleInventorySearch(e){
    currentSearchTerm = e.target.value || '';
    loadInventory();
}

function handleInventoryCategoryChange(e){
    currentCategoryFilter = e.target.value || 'all';
    loadInventory();
}

// --- Cart ---
async function openAddToCartPreview(id){
    const inventory = await getAllInventory();
    const invItem = inventory.find(i => i.id === id);
    if (!invItem) {
        showCashierNotification('Item not found in inventory.', 'danger', 4000);
        return;
    }

    const existing = cart.find(c => c.id === id);
    const qtyInCart = existing ? existing.qty : 0;
    const stockLeft = invItem.stock - qtyInCart;
    if (stockLeft <= 0) {
        flashInventoryErrorBorder(id);
        showCashierNotification('Cannot add. Item is out of stock.', 'warning', 4000);
        return;
    }

    pendingAddItem = {
        id: invItem.id,
        name: invItem.name,
        price: invItem.price,
        category: invItem.category,
        image: invItem.image || '',
        maxQty: stockLeft
    };

    const nameEl = document.getElementById('add-to-cart-name');
    const priceEl = document.getElementById('add-to-cart-price');
    const stockEl = document.getElementById('add-to-cart-stock');
    const imageEl = document.getElementById('add-to-cart-image');
    const qtyInput = document.getElementById('add-to-cart-qty');
    const statusEl = document.getElementById('add-to-cart-status');
    if (nameEl) nameEl.textContent = invItem.name || '';
    if (priceEl) priceEl.textContent = (invItem.price || 0).toFixed(2);
    if (stockEl) stockEl.textContent = stockLeft;
    if (imageEl) {
        if (invItem.image) {
            imageEl.src = invItem.image;
            imageEl.style.display = 'block';
        } else {
            imageEl.src = '';
            imageEl.style.display = 'none';
        }
    }
    if (qtyInput) {
        qtyInput.value = 1;
        qtyInput.min = 1;
        qtyInput.max = stockLeft;
    }

    if (statusEl) {
        if (stockLeft > 0 && stockLeft <= 5) {
            const msg = stockLeft === 1
                ? 'Low stock: only 1 item left.'
                : `Low stock: only ${stockLeft} items left.`;
            statusEl.textContent = msg;
            statusEl.style.display = 'block';
            statusEl.classList.remove('text-danger');
            statusEl.classList.add('text-warning');
        } else {
            statusEl.textContent = '';
            statusEl.style.display = 'none';
        }
    }

    const modalEl = document.getElementById('addToCartModal');
    if (modalEl && window.bootstrap) {
        const modal = new bootstrap.Modal(modalEl);
        modal.show();
    }
}

async function addToCart(id,name,price,category, qty = 1){
    // Re-check inventory from DB to avoid overselling
    const inventory = await getAllInventory();
    const invItem = inventory.find(i=>i.id===id);
    if(!invItem){
        showCashierNotification('Item not found in inventory.', 'danger', 4000);
        return false;
    }

    const existing = cart.find(c=>c.id===id);
    const qtyInCart = existing ? existing.qty : 0;
    const stockLeft = invItem.stock - qtyInCart;
    if(stockLeft <= 0){
        flashInventoryErrorBorder(id);
        showCashierNotification('Cannot add. Item is out of stock.', 'warning', 4000);
        return false;
    }
    if (qty > stockLeft) {
        flashInventoryErrorBorder(id);
        showCashierNotification(`Cannot add ${qty}. Only ${stockLeft} in stock.`, 'warning', 4000);
        return false;
    }

    if(existing) existing.qty += qty;
    else cart.push({id,name,price,category,qty});

    loadCart();
    await loadInventory();
    return true;
}

async function handleAddToCartProceed(){
    if (!pendingAddItem) return;

    const qtyInput = document.getElementById('add-to-cart-qty');
    const raw = qtyInput ? parseInt(qtyInput.value, 10) : 0;
    const qty = isNaN(raw) ? 0 : raw;
    const statusEl = document.getElementById('add-to-cart-status');

    if (statusEl) {
        statusEl.textContent = '';
        statusEl.style.display = 'none';
        statusEl.classList.remove('text-danger');
        statusEl.classList.add('text-warning');
    }

    if (!qty || qty <= 0) {
        if (statusEl) {
            statusEl.textContent = 'Please enter a valid quantity.';
            statusEl.style.display = 'block';
        }
        showCashierNotification('Please enter a valid quantity.', 'warning', 3000);
        return;
    }
    if (qty > pendingAddItem.maxQty) {
        if (statusEl) {
            statusEl.textContent = `Cannot add ${qty}. Only ${pendingAddItem.maxQty} in stock.`;
            statusEl.style.display = 'block';
            statusEl.classList.remove('text-warning');
            statusEl.classList.add('text-danger');
        }
        showCashierNotification(`Cannot add ${qty}. Only ${pendingAddItem.maxQty} in stock.`, 'warning', 4000);
        return;
    }

    await addToCart(pendingAddItem.id, pendingAddItem.name, pendingAddItem.price, pendingAddItem.category, qty);

    const modalEl = document.getElementById('addToCartModal');
    if (modalEl && window.bootstrap) {
        const instance = bootstrap.Modal.getInstance(modalEl);
        if (instance) instance.hide();
    }

    pendingAddItem = null;
}

function updateChangeDisplay(){
    const amountInput = document.getElementById('amount-given');
    const changeSpan = document.getElementById('change-amount');
    const totalEl = document.getElementById('cart-total');
    if (!amountInput || !changeSpan || !totalEl) return;
    const total = parseFloat(totalEl.textContent || '0') || 0;
    const given = parseFloat(amountInput.value || '0') || 0;
    const change = given - total;
    changeSpan.textContent = change > 0 ? change.toFixed(2) : '0.00';
}

function loadCart(){
    const tbody = document.querySelector('#cart-table tbody');
    if (!tbody) return;
    tbody.innerHTML='';
    cart.forEach((c,i)=>{
        const row = `<tr data-index="${i}">
            <td>${c.name}</td>
            <td>${c.price}</td>
            <td>
                <div class="d-inline-flex align-items-center gap-1">
                    <button type="button" class="btn btn-outline-secondary btn-sm cart-qty-decrease" data-index="${i}">-</button>
                    <span>${c.qty}</span>
                    <button type="button" class="btn btn-outline-secondary btn-sm cart-qty-increase" data-index="${i}">+</button>
                </div>
            </td>
            <td>${(c.price*c.qty).toFixed(2)}</td>
        </tr>`;
        tbody.insertAdjacentHTML('beforeend', row);
    });
    const total = cart.reduce((sum,c)=>sum+c.price*c.qty,0);
    document.getElementById('cart-total').textContent = total.toFixed(2);
    updateChangeDisplay();
    updateMobileCartBadge();
}

function updateMobileCartBadge(){
    const badge = document.getElementById('mobileCartCount');
    if (!badge) return;
    const count = cart.reduce((sum, c) => sum + (c.qty || 0), 0);
    if (count > 0) {
        badge.textContent = String(count);
        badge.style.visibility = 'visible';
    } else {
        badge.textContent = '0';
        badge.style.visibility = 'hidden';
    }
}

function removeFromCart(index){
    cart.splice(index,1);
    loadCart();
    loadInventory();
}

function changeCartQuantity(index, delta){
    const item = cart[index];
    if (!item) return;
    const currentQty = item.qty || 0;
    const newQty = currentQty + delta;
    if (newQty <= 0) {
        removeFromCart(index);
        return;
    }
    item.qty = newQty;
    loadCart();
    loadInventory();
}

function voidSelected(){
    // Clear the entire current cart (whole transaction before checkout)
    if (cart.length === 0) {
        showCashierNotification('Cart is already empty.', 'warning', 3000);
        return;
    }
    const confirmVoid = confirm('Clear current cart?');
    if (!confirmVoid) return;

    cart = [];
    loadCart();
    loadInventory();
    showCashierNotification('Cart has been cleared.', 'info', 3000);
}

// --- Checkout ---
async function checkout(){
    if(cart.length===0){
        showCashierNotification('Cart is empty.', 'warning', 3000);
        return;
    }

    // Verify inventory has enough stock for each cart item
    const inventory = await getAllInventory();
    for(const c of cart){
        const invItem = inventory.find(i=>i.id===c.id);
        if(!invItem){
            showCashierNotification(`Item "${c.name}" no longer exists in inventory.`, 'danger', 4000);
            return;
        }
        if(c.qty > invItem.stock){
            showCashierNotification(`Cannot checkout. "${c.name}" has only ${invItem.stock} in stock.`, 'warning', 4000);
            return;
        }
    }

    const total = cart.reduce((sum,c)=>sum+c.price*c.qty,0);
    const amountInput = document.getElementById('amount-given');
    let given = 0;
    let change = 0;
    if (amountInput) {
        const raw = parseFloat(amountInput.value || '0') || 0;
        given = raw;
        if (!amountInput.value || given <= 0) {
            showCashierNotification('Please enter the amount given before checkout.', 'warning', 4000);
            return;
        }
        if (given < total) {
            showCashierNotification(`Given amount (₱${given.toFixed(2)}) is less than total (₱${total.toFixed(2)}).`, 'warning', 4000);
            return;
        }
        change = given - total;
    }

    const date = new Date().toISOString();
    await addSale({ date, items: cart, total, given, change });

    // Apply stock deduction in DB
    for(const c of cart){
        const invItem = inventory.find(i=>i.id===c.id);
        if(invItem){
            invItem.stock -= c.qty;
            await updateInventoryStock(c.id, invItem.stock);
        }
    }

    await addAuditLog({ date, action:'Cashier checked out items'});

    // Try to send the sale to the local print server (optional, non-blocking)
    const salePayload = {
        date,
        total,
        given,
        change,
        items: cart.map(c => ({ id: c.id, name: c.name, price: c.price, qty: c.qty, category: c.category }))
    };
    sendSaleToPrintServer(salePayload).catch(err => {
        console.error('Print server error', err);
    });

    // Build a detailed success message before clearing the cart
    let successMessage = 'Checkout completed successfully.';
    if (given > 0) {
        const itemsSummary = cart.map(c => `${c.qty}× ${c.name}`).join(', ');
        const changeDisplay = change >= 0 ? change.toFixed(2) : '0.00';
        successMessage = `Checkout completed. Paid ₱${given.toFixed(2)}, Total ₱${total.toFixed(2)}, Change ₱${changeDisplay}. Items: ${itemsSummary}`;
    }

    cart=[];
    loadCart();
    if (amountInput) {
        amountInput.value = '';
        updateChangeDisplay();
    }
    await loadInventory();
    await loadSalesHistory();
    showCashierNotification(successMessage, 'success', 4000);
}

async function sendSaleToPrintServer(sale){
    if (!PRINT_SERVER_URL) return;
    try {
        const response = await fetch(PRINT_SERVER_URL + '/print-receipt', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ sale })
        });

        if (!response.ok) {
            console.warn('Print server responded with status', response.status);
            showCashierNotification('Checkout saved, but printing failed. Please check the print server.', 'warning', 3500);
        }
    } catch (err) {
        console.error('Failed to reach print server', err);
        showCashierNotification('Checkout saved, but printer is offline or unreachable.', 'warning', 3500);
    }
}

// --- Done Shift ---
async function doneShift(){
    const confirmShift = confirm('Mark this shift as done?');
    if (!confirmShift) return;

    const date = new Date().toISOString();
    await addAuditLog({ date, action:'Cashier finished shift'});
    showCashierNotification('Shift marked as done and recorded in admin audit logs.', 'info', 3500);
}

// --- Sales History ---
async function openVoidSaleItemModal(){
    const list = document.getElementById('void-sale-item-list');
    const searchInput = document.getElementById('void-sale-search');
    const modalEl = document.getElementById('voidSaleItemModal');
    if (!list || !modalEl) return;

    // Clear previous items
    list.innerHTML = '';

    const sales = await getAllSales();
    sales.sort((a,b)=> new Date(b.date) - new Date(a.date));

    const entries = [];
    sales.forEach(s => {
        if (!s.items) return;
        const d = s.date ? new Date(s.date) : null;
        const formatted = d && !isNaN(d)
            ? d.toLocaleString(undefined, {
                year: 'numeric', month: 'short', day: '2-digit',
                hour: 'numeric', minute: '2-digit', hour12: true
            })
            : (s.date || '');

        s.items.forEach((i, index) => {
            if (i.voided) return; // Skip already voided items
            const label = `${i.qty}× ${i.name} · ${i.category || ''} · ${formatted}`;
            entries.push({ saleId: s.id, itemIndex: index, label });
        });
    });

    if (entries.length === 0) {
        showCashierNotification('No sale items available to void.', 'info', 3500);
        return;
    }

    entries.forEach(entry => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'list-group-item list-group-item-action d-flex justify-content-between align-items-center';
        btn.textContent = entry.label;
        btn.dataset.saleId = entry.saleId;
        btn.dataset.itemIndex = entry.itemIndex;
        btn.addEventListener('click', () => {
            Array.from(list.children).forEach(c => c.classList.remove('active'));
            btn.classList.add('active');
        });
        list.appendChild(btn);
    });

    if (searchInput) {
        searchInput.value = '';
        searchInput.oninput = () => {
            const term = searchInput.value.toLowerCase();
            Array.from(list.children).forEach(btn => {
                const match = btn.textContent.toLowerCase().includes(term);
                btn.style.display = match ? '' : 'none';
            });
        };
    }

    if (modalEl && window.bootstrap) {
        const modal = new bootstrap.Modal(modalEl);
        modal.show();
    }
}

async function confirmVoidSaleItemFromModal(){
    const list = document.getElementById('void-sale-item-list');
    const modalEl = document.getElementById('voidSaleItemModal');
    if (!list) return;

    const active = list.querySelector('.list-group-item.active');
    if (!active) {
        showCashierNotification('Please select an item to void.', 'warning', 3000);
        return;
    }

    const saleId = parseInt(active.dataset.saleId, 10);
    const itemIndex = parseInt(active.dataset.itemIndex, 10);
    if (isNaN(saleId) || isNaN(itemIndex)) {
        showCashierNotification('Invalid selection.', 'danger', 3000);
        return;
    }

    const tbody = document.querySelector('#sales-history-table tbody');
    if (tbody) {
        Array.from(tbody.querySelectorAll('tr')).forEach(r => r.classList.remove('table-active'));
        const row = tbody.querySelector(`tr[data-sale-id="${saleId}"][data-item-index="${itemIndex}"]`);
        if (row) {
            row.classList.add('table-active');
        }
    }

    if (modalEl && window.bootstrap) {
        const instance = bootstrap.Modal.getInstance(modalEl) || new bootstrap.Modal(modalEl);
        instance.hide();
    }

    await handleVoidSaleItem();
}

async function handleVoidSaleItem(){
    const tbody = document.querySelector('#sales-history-table tbody');
    if (!tbody) return;

    const selectedRow = tbody.querySelector('tr.table-active');
    if (!selectedRow) {
        showCashierNotification('Please select an item in Sales History to void.', 'warning', 3500);
        return;
    }

    const saleIdRaw = selectedRow.getAttribute('data-sale-id');
    const itemIndexRaw = selectedRow.getAttribute('data-item-index');
    const saleId = saleIdRaw ? parseInt(saleIdRaw, 10) : NaN;
    const itemIndex = itemIndexRaw ? parseInt(itemIndexRaw, 10) : NaN;

    if (isNaN(saleId) || isNaN(itemIndex)) {
        showCashierNotification('Unable to identify the selected sale item.', 'danger', 4000);
        return;
    }

    const sales = await getAllSales();
    const sale = sales.find(s => s.id === saleId);
    if (!sale || !sale.items || !sale.items[itemIndex]) {
        showCashierNotification('Selected sale item could not be found.', 'danger', 4000);
        return;
    }

    const lineItem = sale.items[itemIndex];
    if (lineItem.voided) {
        showCashierNotification('This item has already been voided.', 'info', 3000);
        return;
    }

    const confirmVoid = confirm(`Void ${lineItem.qty}× ${lineItem.name}?\nThis will auto-return the quantity to inventory.`);
    if (!confirmVoid) return;

    let reason = prompt('Reason for void (optional):', '');
    if (reason === null) {
        // User cancelled the prompt entirely; do not proceed.
        return;
    }
    reason = reason.trim();

    const voidDate = new Date().toISOString();

    try {
        // Auto-return stock to inventory for this item
        const inventory = await getAllInventory();
        const invItem = inventory.find(i => i.id === lineItem.id);
        if (invItem) {
            const newStock = (invItem.stock || 0) + (lineItem.qty || 0);
            await updateInventoryStock(invItem.id, newStock);
        }

        // Mark the line item as voided with time and reason
        sale.items[itemIndex] = Object.assign({}, lineItem, {
            voided: true,
            voidReason: reason,
            voidDate
        });

        await updateSale(sale);

        // Record in audit logs for admin visibility
        await addAuditLog({
            date: voidDate,
            action: `Cashier voided sale item: ${lineItem.qty}× ${lineItem.name} (reason: ${reason || 'n/a'})`
        });

        await loadInventory();
        await loadSalesHistory();

        const when = new Date(voidDate).toLocaleString();
        const reasonPart = reason ? ` Reason: ${reason}.` : '';
        showCashierNotification(`Item voided: ${lineItem.qty}× ${lineItem.name}. Stock returned to inventory. Time: ${when}.${reasonPart}`, 'info', 4500);
    } catch (err) {
        console.error('Failed to void sale item', err);
        showCashierNotification('Failed to void item. Please try again.', 'danger', 4000);
    }
}

async function loadSalesHistory(){
    const sales = await getAllSales();
    sales.sort((a,b)=> new Date(b.date) - new Date(a.date));
    const tbody = document.querySelector('#sales-history-table tbody');
    if (!tbody) return;
    tbody.innerHTML='';
    sales.forEach(s=>{
        if (!s.items) return;
        s.items.forEach((i, index)=>{
            const d = s.date ? new Date(s.date) : null;
            let dateCellHtml = s.date || '';
            if (d && !isNaN(d)) {
                const datePart = d.toLocaleDateString(undefined, {
                    year: 'numeric', month: 'short', day: '2-digit'
                });
                const timePart = d.toLocaleTimeString(undefined, {
                    hour: 'numeric', minute: '2-digit', hour12: true
                });
                dateCellHtml = `<span class="sales-date-main">${datePart}</span><span class="sales-date-sub">${timePart}</span>`;
            }

            const paidDisplay = (typeof s.given === 'number' && !isNaN(s.given))
                ? s.given.toFixed(2)
                : '-';
            const changeDisplay = (typeof s.change === 'number' && !isNaN(s.change))
                ? s.change.toFixed(2)
                : '-';

            const isVoided = !!i.voided;
            const nameCell = isVoided
                ? `${i.name} <span class="badge bg-secondary ms-1">VOIDED</span>`
                : i.name;
            const rowClass = isVoided ? 'sales-history-voided' : '';

            const row = `
                <tr class="${rowClass}" data-sale-id="${s.id}" data-item-index="${index}">
                    <td>${nameCell}</td>
                    <td>${i.price}</td>
                    <td>${i.qty}</td>
                    <td>${i.category}</td>
                    <td>${paidDisplay}</td>
                    <td>${changeDisplay}</td>
                    <td class="sales-history-date">${dateCellHtml}</td>
                </tr>`;
            tbody.insertAdjacentHTML('beforeend', row);
        });
    });
}

function setupSalesHistorySelection(){
    const tbody = document.querySelector('#sales-history-table tbody');
    if (!tbody) return;
    tbody.addEventListener('click', (e)=>{
        const row = e.target.closest('tr');
        if (!row) return;
        Array.from(tbody.querySelectorAll('tr')).forEach(r=>r.classList.remove('table-active'));
        row.classList.add('table-active');
    });
}

// --- Expenses ---
async function addExpense(e){
    e.preventDefault();
    const description = document.getElementById('expense-desc').value;
    const cash = parseFloat(document.getElementById('expense-cash').value) || 0;
    const gcash = parseFloat(document.getElementById('expense-gcash').value) || 0;
    const date = new Date().toISOString();
    await addJournalEntry({ type:'expense', date, description, cash, gcash });
    await addAuditLog({ date, action:`Cashier added expense: ${description}` });
    e.target.reset();
    showCashierNotification('Expense added successfully.', 'success', 3000);
}
