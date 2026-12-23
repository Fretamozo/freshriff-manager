// 🔥 Configuración de Firebase
const firebaseConfig = {
    apiKey: "AIzaSyDITBqeb39WP2m6wCuTgVyKHwTLg2kIjYc",
    authDomain: "freshriff-manager.firebaseapp.com",
    projectId: "freshriff-manager",
    storageBucket: "freshriff-manager.firebasestorage.app",
    messagingSenderId: "208409965363",
    appId: "1:208409965363:web:8b2f370990a153a9518446"
};

// Inicializar Firebase (versión compat)
firebase.initializeApp(firebaseConfig);
const db = firebase.firestore();

const DEFAULT_DISCOUNT_SETTINGS = {
    volumeEnabled: true,
    volumeTiers: { 3: 10, 4: 12, 5: 15, 6: 18, 7: 20 },
    time3mEnabled: true,
    time3mPercent: 10,
};

function createDefaultPromos() {
    return [
        {
            id: "promo_bienvenida",
            name: "Promo Bienvenida",
            description: "Descuento exclusivo en el primer mes por cada app que el cliente nunca haya contratado antes.",
            active: true,
            scope: "first_time_platform",
            discountMode: "tiered",
            flatPercent: 25,
            tiers: { 1: 15, 2: 15, 3: 25 },
            platforms: [],
            autoApply: true,
        }
    ];
}

// Variables globales
let appData = {
    accounts: [],
    clients: [],
    payments: [],
    customPlatforms: [],
    platformLogos: {},
    platformDefaults: {},
    hiddenBuiltinPlatforms: [],
    discountSettings: JSON.parse(JSON.stringify(DEFAULT_DISCOUNT_SETTINGS)),
    promos: createDefaultPromos(),
};

let currentSortField = "lastName";
let currentSortDirection = "desc";
let activePlatformFilters = new Set();
let expandedClientPins = new Set();
let accountPlatformFilter = "ALL";
let accountsOnlyFree = false;
let catalogFilter = "all";
let currentCart = [];
let editCurrentCart = [];
let addClientSelectedPromos = new Set();
let editClientSelectedPromos = new Set();
let renewSelectedPromos = new Set();
let editingClientPin = null;
let editingClientOriginalPaymentDate = "";
let pendingNewPlatformLogo = null;
let pendingEditPlatformLogo = null;
let pendingBuiltinLogo = null;
let selectedMonth = new Date().getMonth();
let selectedYear = new Date().getFullYear();
let currentRenewPin = null;
let changeExpiryAssignmentIndex = null;
let selectedRenewalMonths = 1;
let renewalCostPreview = 0;
let isDataLoaded = false;
let unsubscribe = null;

const MONTH_NAMES = [
    "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio",
    "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"
];

let PLATFORM_CONFIG = {
    Netflix: { icon: "🎬", color: "netflix", hasSubtypes: true, subtypes: { "Smart TV": { profiles: 3 }, "Móvil/PC": { profiles: 4 } } },
    "Disney+": { icon: "✨", color: "disney", hasSubtypes: true, subtypes: { "Smart": { profiles: 2 }, "Común": { profiles: 6 } } },
    "Prime Video": { icon: "📦", color: "prime", hasSubtypes: false, profiles: 6 },
    "HBO Max": { icon: "🎭", color: "hbo", hasSubtypes: false, profiles: 5 },
    "YouTube Premium": { icon: "▶️", color: "youtube", hasSubtypes: false, profiles: 5 },
    "Universal+": { icon: "🌍", color: "universal", hasSubtypes: false, profiles: 5 },
    "Crunchyroll": { icon: "🍥", color: "crunchyroll", hasSubtypes: false, profiles: 5 },
    "Apple TV+": { icon: "🍎", color: "appletv", hasSubtypes: false, profiles: 6 },
    "Paramount+": { icon: "⛰️", color: "paramount", hasSubtypes: false, profiles: 6 },
};

const WILDCARD_CONFIG = {
    Netflix: { "Smart TV": 1, "Móvil/PC": 0 },
    "Disney+": { "Smart": 1, "Común": 1 },
};

const BUILTIN_PLATFORM_NAMES = Object.keys(PLATFORM_CONFIG);

function escapeAttr(str) {
    return String(str || "").replace(/\\/g, "\\\\").replace(/'/g, "\\'").replace(/"/g, "&quot;");
}

function getPlatformConfig(platform) {
    return PLATFORM_CONFIG[platform] || { icon: "📺", color: "custom-platform", hasSubtypes: false, profiles: 5 };
}

function getWildcardCountFor(platform, deviceType) {
    return (WILDCARD_CONFIG[platform] && WILDCARD_CONFIG[platform][deviceType]) || 0;
}

function platformHasSubtypes(platform) {
    return !!(PLATFORM_CONFIG[platform] && PLATFORM_CONFIG[platform].hasSubtypes);
}

function getVisibleBuiltinPlatformNames() {
    const hidden = new Set(appData.hiddenBuiltinPlatforms || []);
    return BUILTIN_PLATFORM_NAMES.filter((name) => !hidden.has(name));
}

function getAllActiveCatalogPlatformNames() {
    return [
        ...getVisibleBuiltinPlatformNames(),
        ...(appData.customPlatforms || []).map((cp) => cp.name),
    ];
}

function getPlatformDefaultKey(platform, deviceType) {
    return platformHasSubtypes(platform) && deviceType ? `${platform}::${deviceType}` : platform;
}

function getPlatformDefaults(platform, deviceType) {
    const key = getPlatformDefaultKey(platform, deviceType);
    const saved = (appData.platformDefaults || {})[key];
    if (saved) return saved;

    const cp = (appData.customPlatforms || []).find((p) => p.name === platform);
    if (cp && (cp.defaultPrice != null || cp.defaultCost != null)) {
        return { price: cp.defaultPrice, cost: cp.defaultCost };
    }
    return null;
}

function normalizeDiscountSettings(raw) {
    const s = raw || {};
    const vt = s.volumeTiers || {};
    return {
        volumeEnabled: s.volumeEnabled !== undefined ? !!s.volumeEnabled : true,
        volumeTiers: {
            3: vt[3] !== undefined ? Number(vt[3]) : 10,
            4: vt[4] !== undefined ? Number(vt[4]) : 12,
            5: vt[5] !== undefined ? Number(vt[5]) : 15,
            6: vt[6] !== undefined ? Number(vt[6]) : 18,
            7: vt[7] !== undefined ? Number(vt[7]) : 20,
        },
        time3mEnabled: s.time3mEnabled !== undefined ? !!s.time3mEnabled : true,
        time3mPercent: s.time3mPercent !== undefined ? Number(s.time3mPercent) : 10,
    };
}

// =========================================================
// Helpers de Fechas (seguros para zona horaria local AR)
// =========================================================

function parseLocalDate(dateInput) {
    if (!dateInput) return new Date(NaN);
    if (dateInput instanceof Date) return new Date(dateInput.getTime());
    if (typeof dateInput === "string") {
        const ymd = dateInput.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
        if (ymd) {
            return new Date(parseInt(ymd[1], 10), parseInt(ymd[2], 10) - 1, parseInt(ymd[3], 10));
        }
    }
    return new Date(dateInput);
}

function toLocalDateInputValue(dateInput) {
    const d = dateInput ? parseLocalDate(dateInput) : new Date();
    if (isNaN(d.getTime())) return "";
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
}

function formatDate(dateString) {
    if (!dateString) return "-";
    const date = parseLocalDate(dateString);
    if (isNaN(date.getTime())) return dateString;
    return date.toLocaleDateString("es-AR", { day: "2-digit", month: "2-digit", year: "numeric" });
}

function calculateExpiryDate(startDate, monthsToAdd) {
    const date = parseLocalDate(startDate);
    const originalDay = date.getDate();
    date.setMonth(date.getMonth() + monthsToAdd);
    if (date.getDate() !== originalDay) date.setDate(0);
    date.setHours(0, 0, 0, 0);
    return date;
}

function getExactDaysBetween(startDate, endDate) {
    const start = parseLocalDate(startDate);
    const end = parseLocalDate(endDate);
    start.setHours(0, 0, 0, 0);
    end.setHours(0, 0, 0, 0);
    return Math.round((end - start) / (1000 * 60 * 60 * 24));
}

function getDaysRemaining(endDate) {
    const end = parseLocalDate(endDate);
    const today = new Date();
    end.setHours(0, 0, 0, 0);
    today.setHours(0, 0, 0, 0);
    return Math.round((end - today) / (1000 * 60 * 60 * 24));
}

// =========================================================
// Estado e Historial de Clientes
// =========================================================

function isClientActive(client) {
    return !!(client && Array.isArray(client.assignments) && client.assignments.length > 0);
}

function getClientPlatformHistory(client) {
    if (!client) return [];
    const set = new Set(Array.isArray(client.platformHistory) ? client.platformHistory : []);
    (client.assignments || []).forEach((a) => {
        if (a.platform) set.add(a.platform);
    });
    return [...set];
}

function recordClientPlatformHistory(client, platformNames, appliedPromos) {
    if (!client) return;
    const set = new Set(getClientPlatformHistory(client));
    (platformNames || []).forEach((p) => {
        if (p) set.add(p);
    });
    client.platformHistory = [...set];
    client.hasCompletedFirstPurchase = true;

    if (appliedPromos && appliedPromos.length > 0) {
        if (!Array.isArray(client.usedPromos)) client.usedPromos = [];
        const todayStr = toLocalDateInputValue(new Date());
        appliedPromos.forEach((ap) => {
            client.usedPromos.push({
                promoId: ap.promoId,
                promoName: ap.promoName,
                platforms: ap.platforms,
                date: todayStr,
            });
        });
    }
}

function getClientDaysLeft(client) {
    if (!isClientActive(client)) return null;
    return Math.min(...client.assignments.map((a) => getDaysRemaining(a.expiryDate)));
}

function getClientSeverity(client) {
    const days = getClientDaysLeft(client);
    if (days === null) return 0;
    if (days <= 0) return 4;
    if (days <= 3) return 3;
    if (days <= 10) return 2;
    return 1;
}

function isProfileSellable(p) {
    return !p.occupied && !p.blocked;
}

function getStatusByDays(days) {
    if (days === null || !Number.isFinite(days)) {
        return { class: "badge-muted", text: "Dado de baja", color: "muted" };
    }
    if (days > 10) return { class: "badge-success", text: "Activo", color: "success" };
    if (days > 3) return { class: "badge-warning", text: "Por vencer", color: "warning" };
    if (days > 0) return { class: "badge-danger", text: "Crítico", color: "danger" };
    if (days === 0) return { class: "badge-danger", text: "Vence hoy", color: "danger" };
    return { class: "badge-danger", text: "Vencido", color: "danger" };
}

function formatDaysBadge(days) {
    if (days === null || !Number.isFinite(days)) return "—";
    if (days < 0) {
        const late = Math.abs(days);
        return `Vencido hace ${late} ${late === 1 ? "día" : "días"}`;
    }
    if (days === 0) return "Vence hoy";
    return `${days} ${days === 1 ? "día" : "días"}`;
}

function formatDaysShort(days) {
    if (days === null || !Number.isFinite(days)) return "—";
    if (days < 0) {
        const late = Math.abs(days);
        return `${late} ${late === 1 ? "día" : "días"} de atraso`;
    }
    if (days === 0) return "Vence hoy";
    return `${days} ${days === 1 ? "día" : "días"}`;
}

// =========================================================
// Motor Unificado de Promos y Descuentos
// =========================================================

function getPromoScopeLabel(scope) {
    switch (scope) {
        case "first_time_platform": return "🆕 1ra vez por app (1er mes)";
        case "first_time_client": return "👤 Solo clientes nuevos (1er mes)";
        case "all_1m": return "📅 Todas las compras de 1 mes";
        case "all_any": return "🌐 Cualquier duración";
        default: return "🏷️ Promo";
    }
}

function getPromoRateSummary(promo) {
    if (promo.discountMode === "tiered") {
        const t = promo.tiers || {};
        const p1 = Number(t[1] || 0);
        const p2 = Number(t[2] || 0);
        const p3 = Number(t[3] || 0);
        if (p1 === p2) {
            return `1–2 apps: ${p1}% • 3+ apps: ${p3}%`;
        }
        return `1 app: ${p1}% • 2 apps: ${p2}% • 3+ apps: ${p3}%`;
    }
    return `${Number(promo.flatPercent || 0)}% OFF fijo`;
}

function isPromoEligibleForClientContext(promo, client, isNewClient) {
    if (!promo || !promo.active) return false;
    if (promo.scope === "first_time_client") {
        return isNewClient || !client || !client.hasCompletedFirstPurchase;
    }
    return true;
}

function isItemEligibleForPromo(item, promo, client, isNewClient) {
    if (!promo || !promo.active) return false;

    // Verificar filtro de plataformas de la promo
    if (Array.isArray(promo.platforms) && promo.platforms.length > 0) {
        if (!promo.platforms.includes(item.platform)) return false;
    }

    // Verificar duración
    const requiresFirstMonth = promo.scope !== "all_any";
    if (requiresFirstMonth && item.durationMonths !== 1) return false;

    // Verificar alcance
    if (promo.scope === "first_time_platform") {
        if (item.isRenewal) return false;
        const history = getClientPlatformHistory(client);
        if (history.includes(item.platform)) return false;
        return true;
    }

    if (promo.scope === "first_time_client") {
        if (item.isRenewal) return false;
        return isNewClient || !client || !client.hasCompletedFirstPurchase;
    }

    if (promo.scope === "all_1m") {
        return item.durationMonths === 1;
    }

    if (promo.scope === "all_any") {
        return true;
    }

    return false;
}

function getPromoPercentForCount(promo, eligibleDistinctCount) {
    if (eligibleDistinctCount <= 0) return 0;
    if (promo.discountMode === "tiered") {
        const t = promo.tiers || {};
        if (eligibleDistinctCount >= 3) return Number(t[3] ?? t[2] ?? t[1] ?? 0);
        if (eligibleDistinctCount === 2) return Number(t[2] ?? t[1] ?? 0);
        return Number(t[1] ?? 0);
    }
    return Number(promo.flatPercent || 0);
}

function getBaseVolumeDiscountFor(distinctPlatforms1m, totalProfiles1m) {
    const settings = normalizeDiscountSettings(appData.discountSettings);
    if (!settings.volumeEnabled || totalProfiles1m < 3 || distinctPlatforms1m < 3) {
        return { rate: 0, percent: 0, label: "" };
    }
    const tiers = settings.volumeTiers;
    let percent = 0;
    let tierLabel = "";
    if (distinctPlatforms1m >= 7) { percent = tiers[7] || 0; tierLabel = "7+ plataformas"; }
    else if (distinctPlatforms1m === 6) { percent = tiers[6] || 0; tierLabel = "6 plataformas"; }
    else if (distinctPlatforms1m === 5) { percent = tiers[5] || 0; tierLabel = "5 plataformas"; }
    else if (distinctPlatforms1m === 4) { percent = tiers[4] || 0; tierLabel = "4 plataformas"; }
    else if (distinctPlatforms1m === 3) { percent = tiers[3] || 0; tierLabel = "3 plataformas"; }

    if (percent <= 0) return { rate: 0, percent: 0, label: "" };
    return {
        rate: percent / 100,
        percent,
        label: `Descuento por Cantidad (${tierLabel} -${percent}%)`,
        shortLabel: `${tierLabel} (-${percent}%)`,
    };
}

function getBaseTime3mDiscount() {
    const settings = normalizeDiscountSettings(appData.discountSettings);
    if (!settings.time3mEnabled || !settings.time3mPercent || settings.time3mPercent <= 0) {
        return { rate: 0, percent: 0, label: "" };
    }
    const pct = settings.time3mPercent;
    return {
        rate: pct / 100,
        percent: pct,
        label: `Descuento por Tiempo (3 meses -${pct}%)`,
        shortLabel: `3 meses (-${pct}%)`,
    };
}

// Evalúa precios y descuentos de cualquier carrito o renovación de forma unificada
function evaluatePricing(items, client, isNewClient, selectedPromoIds) {
    const items1m = items.filter((i) => i.durationMonths === 1);
    const distinctPlatforms1m = new Set(items1m.map((i) => i.platform)).size;
    const totalProfiles1m = items1m.reduce((sum, i) => sum + (i.quantity || 1), 0);

    const baseVol = getBaseVolumeDiscountFor(distinctPlatforms1m, totalProfiles1m);
    const baseTime = getBaseTime3mDiscount();

    // Evaluar promos personalizadas habilitadas
    const activeSelectedPromos = (appData.promos || []).filter(
        (p) => p.active && (!selectedPromoIds || selectedPromoIds.has(p.id))
    );

    const promoCandidatesByItem = items.map(() => []);

    activeSelectedPromos.forEach((promo) => {
        const eligibleIndices = [];
        const eligiblePlatformSet = new Set();

        items.forEach((item, idx) => {
            if (isItemEligibleForPromo(item, promo, client, isNewClient)) {
                eligibleIndices.push(idx);
                eligiblePlatformSet.add(item.platform);
            }
        });

        const eligibleDistinct = eligiblePlatformSet.size;
        if (eligibleDistinct === 0) return;

        const pct = getPromoPercentForCount(promo, eligibleDistinct);
        if (pct <= 0) return;

        eligibleIndices.forEach((idx) => {
            promoCandidatesByItem[idx].push({
                source: "custom_promo",
                promoId: promo.id,
                promoName: promo.name,
                percent: pct,
                rate: pct / 100,
                label: `${promo.name} (-${pct}%)`,
                shortLabel: `${promo.name} (-${pct}%)`,
                color: "var(--success)",
            });
        });
    });

    let subtotal = 0;
    let totalDiscount = 0;
    const breakdownMap = new Map();
    const appliedPromosMap = new Map();

    const evaluatedItems = items.map((item, idx) => {
        const qty = item.quantity || 1;
        const months = item.durationMonths || 1;
        const itemSubtotal = (item.pricePerProfile || 0) * qty * months;
        subtotal += itemSubtotal;

        const candidates = [];
        if (months === 1 && baseVol.rate > 0) {
            candidates.push({
                source: "base_volume",
                promoId: null,
                promoName: baseVol.label,
                percent: baseVol.percent,
                rate: baseVol.rate,
                label: baseVol.label,
                shortLabel: baseVol.shortLabel,
                color: "var(--accent-primary)",
            });
        } else if (months === 3 && baseTime.rate > 0) {
            candidates.push({
                source: "base_time",
                promoId: null,
                promoName: baseTime.label,
                percent: baseTime.percent,
                rate: baseTime.rate,
                label: baseTime.label,
                shortLabel: baseTime.shortLabel,
                color: "var(--warning)",
            });
        }

        promoCandidatesByItem[idx].forEach((c) => candidates.push(c));

        // Elegir el mayor beneficio (en empate priorizar promo personalizada)
        let best = null;
        candidates.forEach((c) => {
            if (!best || c.rate > best.rate || (c.rate === best.rate && c.source === "custom_promo" && best.source !== "custom_promo")) {
                best = c;
            }
        });

        const itemDiscount = best ? itemSubtotal * best.rate : 0;
        const itemTotal = itemSubtotal - itemDiscount;
        totalDiscount += itemDiscount;

        if (best && itemDiscount > 0) {
            const key = best.label;
            if (!breakdownMap.has(key)) {
                breakdownMap.set(key, {
                    label: best.label,
                    source: best.source,
                    color: best.color,
                    amount: 0,
                    platforms: new Set(),
                });
            }
            const entry = breakdownMap.get(key);
            entry.amount += itemDiscount;
            entry.platforms.add(item.platform);

            if (best.source === "custom_promo") {
                if (!appliedPromosMap.has(best.promoId)) {
                    appliedPromosMap.set(best.promoId, {
                        promoId: best.promoId,
                        promoName: best.promoName,
                        platforms: new Set(),
                    });
                }
                appliedPromosMap.get(best.promoId).platforms.add(item.platform);
            }
        }

        return {
            ...item,
            itemSubtotal,
            discount: itemDiscount,
            total: itemTotal,
            discountType: best ? best.shortLabel : "",
            discountSource: best ? best.source : "none",
        };
    });

    const discountBreakdown = [...breakdownMap.values()].map((entry) => ({
        ...entry,
        platforms: [...entry.platforms],
    }));

    const appliedPromos = [...appliedPromosMap.values()].map((p) => ({
        ...p,
        platforms: [...p.platforms],
    }));

    return {
        items: evaluatedItems,
        subtotal,
        totalDiscount,
        grandTotal: subtotal - totalDiscount,
        discountBreakdown,
        appliedPromos,
        distinctPlatforms: new Set(items.map((i) => i.platform)).size,
        totalProfiles: items.reduce((sum, i) => sum + (i.quantity || 1), 0),
    };
}

function initSelectedPromosForContext(targetSet, client, isNewClient) {
    targetSet.clear();
    (appData.promos || []).forEach((p) => {
        if (p.active && p.autoApply && isPromoEligibleForClientContext(p, client, isNewClient)) {
            targetSet.add(p.id);
        }
    });
}

function renderPromoToggleStrip(containerId, client, isNewClient, selectedSet, toggleFnName) {
    const container = document.getElementById(containerId);
    if (!container) return;

    const eligiblePromos = (appData.promos || []).filter((p) =>
        isPromoEligibleForClientContext(p, client, isNewClient)
    );

    if (eligiblePromos.length === 0) {
        container.style.display = "none";
        container.innerHTML = "";
        return;
    }

    container.style.display = "block";
    container.innerHTML = `
        <div class="promo-toggle-strip-title">🏷️ Promos habilitadas para esta operación</div>
        <div class="promo-toggle-chips">
            ${eligiblePromos.map((p) => {
                const isOn = selectedSet.has(p.id);
                const safeId = escapeAttr(p.id);
                return `
                    <button type="button" class="promo-chip-toggle${isOn ? " active" : ""}"
                        onclick="${toggleFnName}('${safeId}')"
                        title="${escapeAttr(getPromoScopeLabel(p.scope) + " • " + getPromoRateSummary(p))}">
                        <span>${isOn ? "✅" : "⭕"}</span>
                        <span>${p.name}</span>
                        <span style="opacity: 0.8; font-family: var(--font-mono); font-size: 11px;">(${getPromoRateSummary(p)})</span>
                    </button>
                `;
            }).join("")}
        </div>
    `;
}

function toggleAddClientPromo(promoId) {
    if (addClientSelectedPromos.has(promoId)) addClientSelectedPromos.delete(promoId);
    else addClientSelectedPromos.add(promoId);
    renderPromoToggleStrip("addClientPromosBar", null, true, addClientSelectedPromos, "toggleAddClientPromo");
    updatePriceSummary();
}

function toggleEditClientPromo(promoId) {
    const client = appData.clients.find((c) => c.pin === editingClientPin);
    if (editClientSelectedPromos.has(promoId)) editClientSelectedPromos.delete(promoId);
    else editClientSelectedPromos.add(promoId);
    renderPromoToggleStrip("editClientPromosBar", client, false, editClientSelectedPromos, "toggleEditClientPromo");
    updateEditPriceSummary();
}

function toggleRenewPromo(promoId) {
    const client = appData.clients.find((c) => c.pin === currentRenewPin);
    if (renewSelectedPromos.has(promoId)) renewSelectedPromos.delete(promoId);
    else renewSelectedPromos.add(promoId);
    renderPromoToggleStrip("renewPromosBar", client, false, renewSelectedPromos, "toggleRenewPromo");
    calculateAndShowRenewalCost();
}

function renderDynamicDiscountInfoBox() {
    const box = document.getElementById("addClientDiscountInfo");
    if (!box) return;

    const settings = normalizeDiscountSettings(appData.discountSettings);
    const lines = [];

    if (settings.time3mEnabled && settings.time3mPercent > 0) {
        lines.push(`• <span class="highlight-danger">${settings.time3mPercent}% OFF</span> por contratar 3 meses`);
    }
    if (settings.volumeEnabled) {
        const t = settings.volumeTiers;
        lines.push(`• Por cantidad (1 mes): <span class="highlight-danger">${t[3]}%</span> (3) • <span class="highlight-danger">${t[4]}%</span> (4) • <span class="highlight-danger">${t[5]}%</span> (5) • <span class="highlight-danger">${t[6]}%</span> (6) • <span class="highlight-danger">${t[7]}%</span> (7+)`);
    }

    const activePromos = (appData.promos || []).filter((p) => p.active);
    activePromos.forEach((p) => {
        lines.push(`• 🏷️ <strong style="color: #34d399;">${p.name}:</strong> ${getPromoRateSummary(p)} <small style="color: var(--text-muted);">(${getPromoScopeLabel(p.scope)})</small>`);
    });

    if (lines.length === 0) {
        box.innerHTML = `<strong>💡 Descuentos:</strong> No hay descuentos ni promos activas configuradas en 🏷️ Promos.`;
    } else {
        box.innerHTML = `<strong>💡 Descuentos y Promos Vigentes:</strong><br />${lines.join("<br />")}<br /><small class="form-hint">(No acumulables: cada plataforma recibe automáticamente el mayor descuento que le corresponda)</small>`;
    }

    const opt3Label = document.getElementById("renewOption3Label");
    if (opt3Label) {
        opt3Label.textContent = settings.time3mEnabled && settings.time3mPercent > 0
            ? `Ahorra ${settings.time3mPercent}%`
            : "Precio estándar";
    }
}

// =========================================================
// Sección UI: 🏷️ Promos y Reglas Base
// =========================================================

function renderPromosSection() {
    const settings = normalizeDiscountSettings(appData.discountSettings);
    const volChk = document.getElementById("ruleVolumeEnabled");
    if (volChk) volChk.checked = settings.volumeEnabled;
    [3, 4, 5, 6, 7].forEach((n) => {
        const inp = document.getElementById("tierVol" + n);
        if (inp) inp.value = settings.volumeTiers[n];
    });
    const t3Chk = document.getElementById("ruleTime3mEnabled");
    const t3Pct = document.getElementById("ruleTime3mPercent");
    if (t3Chk) t3Chk.checked = settings.time3mEnabled;
    if (t3Pct) t3Pct.value = settings.time3mPercent;

    const grid = document.getElementById("promosListGrid");
    if (!grid) return;

    const promos = appData.promos || [];
    if (promos.length === 0) {
        grid.innerHTML = `
            <div class="empty-state" style="grid-column: 1 / -1;">
                <div class="empty-state-icon">🏷️</div>
                <p>Todavía no creaste promociones personalizadas.<br>Tocá "+ Nueva Promo" para crear tu Promo Bienvenida o cualquier campaña especial.</p>
            </div>
        `;
    } else {
        grid.innerHTML = "";
        promos.forEach((promo) => {
            const safeId = escapeAttr(promo.id);
            const ratePillsHtml = promo.discountMode === "tiered"
                ? `
                    <span class="promo-rate-pill">1 app: ${Number((promo.tiers || {})[1] || 0)}%</span>
                    <span class="promo-rate-pill">2 apps: ${Number((promo.tiers || {})[2] || 0)}%</span>
                    <span class="promo-rate-pill">3+ apps: ${Number((promo.tiers || {})[3] || 0)}%</span>
                  `
                : `<span class="promo-rate-pill">${Number(promo.flatPercent || 0)}% OFF</span>`;

            const platformsChip = Array.isArray(promo.platforms) && promo.platforms.length > 0
                ? `📺 ${promo.platforms.join(", ")}`
                : "📺 Todas las plataformas";

            const card = document.createElement("div");
            card.className = "promo-card" + (promo.active ? "" : " promo-card-paused");
            card.innerHTML = `
                <div class="promo-card-header">
                    <div>
                        <div class="promo-card-title">
                            <span>🏷️ ${promo.name}</span>
                            <span class="badge ${promo.active ? "badge-success" : "badge-muted"}">${promo.active ? "Activa" : "Pausada"}</span>
                        </div>
                        ${promo.description ? `<p class="promo-card-desc" style="margin-top: 6px;">${promo.description}</p>` : ""}
                    </div>
                    <label class="switch-toggle" title="${promo.active ? "Pausar promo" : "Activar promo"}">
                        <input type="checkbox" ${promo.active ? "checked" : ""} onchange="togglePromoActive('${safeId}')" />
                        <span class="switch-slider"></span>
                    </label>
                </div>

                <div class="promo-rate-box">
                    ${ratePillsHtml}
                </div>

                <div class="promo-meta-chips">
                    <span class="promo-meta-chip">${getPromoScopeLabel(promo.scope)}</span>
                    <span class="promo-meta-chip">${promo.autoApply ? "⚡ Automática" : "👆 Manual"}</span>
                    <span class="promo-meta-chip">${platformsChip}</span>
                </div>

                <div class="promo-card-actions">
                    <button type="button" class="btn btn-secondary" style="flex: 2; padding: 8px 12px; font-size: 12px;" onclick="openPromoModal('${safeId}')">
                        ✏️ Editar Promo
                    </button>
                    <button type="button" class="btn btn-danger btn-icon" onclick="deletePromoById('${safeId}')" title="Eliminar promo">
                        🗑️
                    </button>
                </div>
            `;
            grid.appendChild(card);
        });
    }

    renderDynamicDiscountInfoBox();
    updateNavBadges();
}

function handlePromoScopeChange() {
    const scope = document.getElementById("promoScope").value;
    const hint = document.getElementById("promoScopeHint");
    if (!hint) return;
    if (scope === "first_time_platform") {
        hint.textContent = "Solo aplica en el 1er mes de cada app que ese cliente nunca contrató antes. Queda en su historial para siempre.";
    } else if (scope === "first_time_client") {
        hint.textContent = "Solo aplica en la primera compra de un cliente nuevo (1er mes). No aplica en agregados ni renovaciones futuras.";
    } else if (scope === "all_1m") {
        hint.textContent = "Aplica a cualquier compra o renovación de 1 mes (ideal para campañas temporales).";
    } else {
        hint.textContent = "Aplica sin importar la duración (1, 2 o 3 meses) ni el historial del cliente.";
    }
}

function handlePromoModeChange() {
    const mode = document.getElementById("promoDiscountMode").value;
    const flatEl = document.getElementById("promoFlatFields");
    const tieredEl = document.getElementById("promoTieredFields");
    if (flatEl) flatEl.style.display = mode === "flat" ? "block" : "none";
    if (tieredEl) tieredEl.style.display = mode === "tiered" ? "block" : "none";
}

function openPromoModal(promoId) {
    const promo = promoId ? (appData.promos || []).find((p) => p.id === promoId) : null;
    const isEdit = !!promo;

    document.getElementById("promoModalTitle").textContent = isEdit ? "✏️ Editar Promo" : "🏷️ Nueva Promo";
    document.getElementById("promoId").value = isEdit ? promo.id : "";
    document.getElementById("promoName").value = isEdit ? promo.name : "";
    document.getElementById("promoDescription").value = isEdit ? (promo.description || "") : "";
    document.getElementById("promoScope").value = isEdit ? promo.scope : "first_time_platform";
    document.getElementById("promoDiscountMode").value = isEdit ? promo.discountMode : "flat";
    document.getElementById("promoFlatPercent").value = isEdit ? (promo.flatPercent ?? 25) : 25;
    document.getElementById("promoTier1").value = isEdit ? ((promo.tiers || {})[1] ?? 15) : 15;
    document.getElementById("promoTier2").value = isEdit ? ((promo.tiers || {})[2] ?? 15) : 15;
    document.getElementById("promoTier3").value = isEdit ? ((promo.tiers || {})[3] ?? 25) : 25;
    document.getElementById("promoAutoApply").checked = isEdit ? !!promo.autoApply : true;
    document.getElementById("promoActive").checked = isEdit ? !!promo.active : true;

    const delBtn = document.getElementById("promoDeleteBtn");
    if (delBtn) delBtn.style.display = isEdit ? "inline-flex" : "none";

    // Renderizar checkboxes de plataformas disponibles
    const picker = document.getElementById("promoPlatformsPicker");
    if (picker) {
        const selectedPlatforms = new Set(isEdit && Array.isArray(promo.platforms) ? promo.platforms : []);
        const names = getAllActiveCatalogPlatformNames();
        picker.innerHTML = names.map((name) => `
            <label class="promo-platform-chip">
                <input type="checkbox" class="promo-platform-checkbox" value="${escapeAttr(name)}" ${selectedPlatforms.has(name) ? "checked" : ""} />
                <span>${platformIconInline(name, 14)} ${name}</span>
            </label>
        `).join("");
    }

    handlePromoScopeChange();
    handlePromoModeChange();
    openModal("promoModal");
}

document.getElementById("promoForm").addEventListener("submit", function (e) {
    e.preventDefault();

    const id = document.getElementById("promoId").value.trim();
    const name = document.getElementById("promoName").value.trim();
    const description = document.getElementById("promoDescription").value.trim();
    const scope = document.getElementById("promoScope").value;
    const discountMode = document.getElementById("promoDiscountMode").value;
    const flatPercent = parseFloat(document.getElementById("promoFlatPercent").value) || 0;
    const tier1 = parseFloat(document.getElementById("promoTier1").value) || 0;
    const tier2 = parseFloat(document.getElementById("promoTier2").value) || 0;
    const tier3 = parseFloat(document.getElementById("promoTier3").value) || 0;
    const autoApply = document.getElementById("promoAutoApply").checked;
    const active = document.getElementById("promoActive").checked;

    if (!name) {
        alert("⚠️ Ingresá un nombre para la promo.");
        return;
    }

    if (discountMode === "flat" && (flatPercent <= 0 || flatPercent > 100)) {
        alert("⚠️ El porcentaje debe estar entre 1% y 100%.");
        return;
    }

    if (discountMode === "tiered" && tier1 <= 0 && tier2 <= 0 && tier3 <= 0) {
        alert("⚠️ Ingresá al menos un porcentaje mayor a 0%.");
        return;
    }

    const platforms = Array.from(document.querySelectorAll(".promo-platform-checkbox:checked")).map((cb) => cb.value);

    const promoObj = {
        id: id || "promo_" + Date.now(),
        name,
        description,
        scope,
        discountMode,
        flatPercent,
        tiers: { 1: tier1, 2: tier2, 3: tier3 },
        platforms,
        autoApply,
        active,
    };

    if (!Array.isArray(appData.promos)) appData.promos = [];
    const existingIdx = appData.promos.findIndex((p) => p.id === promoObj.id);
    if (existingIdx >= 0) {
        appData.promos[existingIdx] = promoObj;
    } else {
        appData.promos.push(promoObj);
    }

    saveData().then(() => {
        closeModal("promoModal");
        updateAllViews();
        showNotification(`✅ Promo "${name}" guardada correctamente`, "success");
    });
});

function togglePromoActive(promoId) {
    const promo = (appData.promos || []).find((p) => p.id === promoId);
    if (!promo) return;
    promo.active = !promo.active;
    saveData().then(() => {
        updateAllViews();
        showNotification(
            promo.active ? `✅ Promo "${promo.name}" activada` : `⏸️ Promo "${promo.name}" pausada`,
            "info"
        );
    });
}

function deletePromoById(promoId) {
    const promo = (appData.promos || []).find((p) => p.id === promoId);
    if (!promo) return;
    if (!confirm(`¿Eliminar la promo "${promo.name}"?`)) return;

    appData.promos = (appData.promos || []).filter((p) => p.id !== promoId);
    saveData().then(() => {
        closeModal("promoModal");
        updateAllViews();
        showNotification(`✅ Promo "${promo.name}" eliminada`, "success");
    });
}

function deleteCurrentPromo() {
    const id = document.getElementById("promoId").value.trim();
    if (id) deletePromoById(id);
}

document.getElementById("baseDiscountSettingsForm").addEventListener("submit", function (e) {
    e.preventDefault();
    appData.discountSettings = normalizeDiscountSettings({
        volumeEnabled: document.getElementById("ruleVolumeEnabled").checked,
        volumeTiers: {
            3: parseFloat(document.getElementById("tierVol3").value) || 0,
            4: parseFloat(document.getElementById("tierVol4").value) || 0,
            5: parseFloat(document.getElementById("tierVol5").value) || 0,
            6: parseFloat(document.getElementById("tierVol6").value) || 0,
            7: parseFloat(document.getElementById("tierVol7").value) || 0,
        },
        time3mEnabled: document.getElementById("ruleTime3mEnabled").checked,
        time3mPercent: parseFloat(document.getElementById("ruleTime3mPercent").value) || 0,
    });

    saveData().then(() => {
        updateAllViews();
        showNotification("✅ Reglas base de descuento actualizadas", "success");
    });
});

// =========================================================
// Catálogo y Logos de Plataformas
// =========================================================

function rebuildPlatformConfig() {
    const builtins = {};
    BUILTIN_PLATFORM_NAMES.forEach((name) => {
        builtins[name] = PLATFORM_CONFIG[name];
    });

    const merged = { ...builtins };
    (appData.customPlatforms || []).forEach((cp) => {
        merged[cp.name] = {
            icon: cp.icon || "📺",
            color: cp.colorClass || "custom-platform",
            hasSubtypes: false,
            profiles: cp.profiles,
            isCustom: true,
            customColorHex: cp.colorHex || "#3b82f6",
        };
    });
    PLATFORM_CONFIG = merged;
}

function getPlatformLogo(platformName) {
    return (appData.platformLogos || {})[platformName] || null;
}

function platformIconHtml(config, platformName, extraAttrs) {
    const safeCfg = config || getPlatformConfig(platformName);
    const logo = platformName ? getPlatformLogo(platformName) : null;
    const attrs = extraAttrs || "";
    const extraClass = attrs ? " platform-icon-clickable" : "";
    if (logo) {
        return `<div class="platform-icon${extraClass}" style="background: #fff; padding: 5px;" ${attrs}><img src="${logo}" alt="${platformName}" style="width: 100%; height: 100%; object-fit: contain;"></div>`;
    }
    if (safeCfg.isCustom) {
        const hex = safeCfg.customColorHex || "#3b82f6";
        return `<div class="platform-icon${extraClass}" style="background: linear-gradient(135deg, ${hex}, ${hex}cc);" ${attrs}>${safeCfg.icon}</div>`;
    }
    return `<div class="platform-icon ${safeCfg.color}${extraClass}" ${attrs}>${safeCfg.icon}</div>`;
}

function platformIconInline(platformName, size) {
    size = size || 18;
    const logo = getPlatformLogo(platformName);
    if (logo) {
        return `<img src="${logo}" alt="${platformName}" style="width: ${size}px; height: ${size}px; object-fit: contain; vertical-align: middle; border-radius: 4px; background: #fff;">`;
    }
    return getPlatformConfig(platformName).icon;
}

function resizeLogoImage(file) {
    return new Promise((resolve, reject) => {
        if (!file.type.startsWith("image/")) {
            reject(new Error("El archivo elegido no es una imagen"));
            return;
        }
        const reader = new FileReader();
        reader.onerror = () => reject(new Error("No se pudo leer el archivo"));
        reader.onload = (e) => {
            const img = new Image();
            img.onerror = () => reject(new Error("No se pudo leer la imagen"));
            img.onload = () => {
                const maxSize = 160;
                let { width, height } = img;
                if (width > height && width > maxSize) {
                    height = Math.round((height * maxSize) / width);
                    width = maxSize;
                } else if (height > maxSize) {
                    width = Math.round((width * maxSize) / height);
                    height = maxSize;
                }
                const canvas = document.createElement("canvas");
                canvas.width = width;
                canvas.height = height;
                const ctx = canvas.getContext("2d");
                ctx.clearRect(0, 0, width, height);
                ctx.drawImage(img, 0, 0, width, height);
                resolve(canvas.toDataURL("image/png"));
            };
            img.src = e.target.result;
        };
        reader.readAsDataURL(file);
    });
}

function handleNewPlatformLogoChange(input) {
    const file = input.files && input.files[0];
    if (!file) return;

    resizeLogoImage(file)
        .then((dataUrl) => {
            pendingNewPlatformLogo = dataUrl;
            const preview = document.getElementById("newPlatformLogoPreview");
            const wrap = document.getElementById("newPlatformLogoPreviewWrap");
            if (preview) preview.src = dataUrl;
            if (wrap) wrap.style.display = "flex";
        })
        .catch((err) => {
            alert("⚠️ " + err.message);
            input.value = "";
        });
}

function handleEditPlatformLogoChange(input) {
    const file = input.files && input.files[0];
    if (!file) return;

    resizeLogoImage(file)
        .then((dataUrl) => {
            pendingEditPlatformLogo = dataUrl;
            const preview = document.getElementById("editPlatformCatalogLogoPreview");
            const wrap = document.getElementById("editPlatformCatalogLogoPreviewWrap");
            if (preview) preview.src = dataUrl;
            if (wrap) wrap.style.display = "flex";
        })
        .catch((err) => {
            alert("⚠️ " + err.message);
            input.value = "";
        });
}

function removeEditPlatformLogo() {
    pendingEditPlatformLogo = "";
    const wrap = document.getElementById("editPlatformCatalogLogoPreviewWrap");
    const fileInput = document.getElementById("editPlatformCatalogLogoFile");
    if (wrap) wrap.style.display = "none";
    if (fileInput) fileInput.value = "";
}

function openBuiltinLogoModal(platformName) {
    pendingBuiltinLogo = null;
    document.getElementById("builtinLogoPlatformName").value = platformName;
    document.getElementById("builtinLogoModalTitle").textContent = `🖼️ Logo de ${platformName}`;
    const fileInput = document.getElementById("builtinLogoFile");
    if (fileInput) fileInput.value = "";

    const existing = getPlatformLogo(platformName);
    const preview = document.getElementById("builtinLogoPreview");
    const wrap = document.getElementById("builtinLogoPreviewWrap");
    if (existing && preview && wrap) {
        preview.src = existing;
        wrap.style.display = "flex";
    } else if (wrap) {
        wrap.style.display = "none";
    }

    openModal("builtinLogoModal");
}

function handleBuiltinLogoChange(input) {
    const file = input.files && input.files[0];
    if (!file) return;

    resizeLogoImage(file)
        .then((dataUrl) => {
            pendingBuiltinLogo = dataUrl;
            const preview = document.getElementById("builtinLogoPreview");
            const wrap = document.getElementById("builtinLogoPreviewWrap");
            if (preview) preview.src = dataUrl;
            if (wrap) wrap.style.display = "flex";
        })
        .catch((err) => {
            alert("⚠️ " + err.message);
            input.value = "";
        });
}

function removeBuiltinLogo() {
    pendingBuiltinLogo = "";
    const wrap = document.getElementById("builtinLogoPreviewWrap");
    const fileInput = document.getElementById("builtinLogoFile");
    if (wrap) wrap.style.display = "none";
    if (fileInput) fileInput.value = "";
}

function saveBuiltinLogo() {
    const platformName = document.getElementById("builtinLogoPlatformName").value;
    if (!platformName) return;
    if (!appData.platformLogos) appData.platformLogos = {};

    if (pendingBuiltinLogo === "") {
        delete appData.platformLogos[platformName];
    } else if (pendingBuiltinLogo) {
        appData.platformLogos[platformName] = pendingBuiltinLogo;
    }

    saveData().then(() => {
        pendingBuiltinLogo = null;
        closeModal("builtinLogoModal");
        updateAllViews();
        showNotification(`✅ Logo de ${platformName} actualizado`, "success");
    });
}

// =========================================================
// Firebase Persistencia & Migraciones
// =========================================================

function saveData() {
    return db.collection("appData").doc("main").set({
        accounts: appData.accounts,
        clients: appData.clients,
        payments: appData.payments,
        customPlatforms: appData.customPlatforms,
        platformLogos: appData.platformLogos || {},
        platformDefaults: appData.platformDefaults || {},
        hiddenBuiltinPlatforms: appData.hiddenBuiltinPlatforms || [],
        discountSettings: normalizeDiscountSettings(appData.discountSettings),
        promos: Array.isArray(appData.promos) ? appData.promos : [],
        lastUpdated: firebase.firestore.FieldValue.serverTimestamp()
    }).then(() => {
        console.log("✅ Guardado en Firebase");
    }).catch((error) => {
        console.error("❌ Error guardando:", error);
        localStorage.setItem("freshRiffData", JSON.stringify(appData));
        showNotification("⚠️ Error de conexión. Datos guardados localmente temporalmente.", "danger");
    });
}

function migrateUnknownPlatforms() {
    const known = new Set([...BUILTIN_PLATFORM_NAMES, ...(appData.customPlatforms || []).map((cp) => cp.name)]);
    const found = new Map();

    (appData.accounts || []).forEach((acc) => {
        if (!known.has(acc.platform) && !found.has(acc.platform)) {
            found.set(acc.platform, acc.maxProfiles || 5);
        }
    });

    if (found.size === 0) return false;

    found.forEach((profiles, name) => {
        appData.customPlatforms.push({
            id: Date.now() + Math.floor(Math.random() * 1000),
            name,
            profiles,
            icon: "📺",
            colorClass: "custom-platform",
            colorHex: "#3b82f6",
        });
    });
    return true;
}

function migrateWildcardProfiles() {
    let changed = false;

    (appData.accounts || []).forEach((account) => {
        if (!platformHasSubtypes(account.platform)) return;
        const target = getWildcardCountFor(account.platform, account.deviceType);
        if (target === 0) return;

        const current = account.profiles.filter((p) => p.wildcard).length;
        if (current >= target) return;

        const needed = target - current;
        const candidates = [...account.profiles.filter((p) => !p.wildcard)]
            .sort((a, b) => (a.occupied === b.occupied ? 0 : a.occupied ? 1 : -1));

        candidates.slice(0, needed).forEach((p) => {
            p.wildcard = true;
            changed = true;
        });
    });

    return changed;
}

function migrateClientPlatformHistory() {
    let changed = false;
    (appData.clients || []).forEach((client) => {
        if (!Array.isArray(client.platformHistory)) {
            client.platformHistory = [...new Set((client.assignments || []).map((a) => a.platform).filter(Boolean))];
            changed = true;
        }
        if (client.hasCompletedFirstPurchase === undefined) {
            client.hasCompletedFirstPurchase = true;
            changed = true;
        }
    });
    return changed;
}

function hydrateAppData(data) {
    const hadPromosField = data && Array.isArray(data.promos);
    appData = {
        accounts: data.accounts || [],
        clients: data.clients || [],
        payments: data.payments || [],
        customPlatforms: data.customPlatforms || [],
        platformLogos: data.platformLogos || {},
        platformDefaults: data.platformDefaults || {},
        hiddenBuiltinPlatforms: data.hiddenBuiltinPlatforms || [],
        discountSettings: normalizeDiscountSettings(data.discountSettings),
        promos: hadPromosField ? data.promos : createDefaultPromos(),
    };
    return !hadPromosField;
}

function loadData() {
    return db.collection("appData").doc("main").get().then((doc) => {
        if (doc.exists) {
            const seededPromos = hydrateAppData(doc.data());
            console.log("✅ Cargado desde Firebase");
            const migratedPlatforms = migrateUnknownPlatforms();
            const migratedWildcards = migrateWildcardProfiles();
            const migratedHistory = migrateClientPlatformHistory();
            rebuildPlatformConfig();
            if (migratedPlatforms || migratedWildcards || migratedHistory || seededPromos) saveData();
        } else {
            const saved = localStorage.getItem("freshRiffData");
            if (saved) {
                hydrateAppData(JSON.parse(saved));
                migrateUnknownPlatforms();
                migrateWildcardProfiles();
                migrateClientPlatformHistory();
                rebuildPlatformConfig();
                return saveData();
            }
        }
        isDataLoaded = true;
        updateAllViews();
    }).catch((error) => {
        console.error("❌ Error cargando:", error);
        const saved = localStorage.getItem("freshRiffData");
        if (saved) {
            hydrateAppData(JSON.parse(saved));
            rebuildPlatformConfig();
            updateAllViews();
        }
    });
}

function setupRealtimeListener() {
    unsubscribe = db.collection("appData").doc("main").onSnapshot((doc) => {
        if (doc.exists) {
            hydrateAppData(doc.data());
            rebuildPlatformConfig();
            if (!document.querySelector(".modal.active")) {
                updateAllViews();
            }
        }
    }, (error) => {
        console.error("Error en listener:", error);
    });
}

// =========================================================
// Inicialización y Autenticación
// =========================================================

document.addEventListener("DOMContentLoaded", () => {
    const isAuthenticated = sessionStorage.getItem("freshRiffAuth") === "true";

    if (isAuthenticated) {
        showMainContent();
        loadData().then(() => {
            setupRealtimeListener();
        });
    } else {
        showLoginScreen();
    }

    generateMonthSelector();
});

function handleLogin(event) {
    event.preventDefault();
    const email = document.getElementById("loginEmail").value.trim();
    const password = document.getElementById("loginPassword").value;
    const errorDiv = document.getElementById("loginError");

    firebase.auth().signInWithEmailAndPassword(email, password)
        .then(() => {
            sessionStorage.setItem("freshRiffAuth", "true");
            sessionStorage.setItem("freshRiffUser", email);
            errorDiv.classList.remove("show");
            showMainContent();
            loadData().then(() => {
                setupRealtimeListener();
            });
        })
        .catch(() => {
            errorDiv.classList.add("show");
            document.getElementById("loginPassword").value = "";
            document.getElementById("loginPassword").focus();
        });
}

function showLoginScreen() {
    document.getElementById("loginScreen").style.display = "flex";
    document.getElementById("mainContent").classList.remove("authenticated");
    document.getElementById("mainContent").style.display = "none";
}

function showMainContent() {
    document.getElementById("loginScreen").style.display = "none";
    document.getElementById("mainContent").style.display = "block";
    document.getElementById("mainContent").classList.add("authenticated");
    const userEmail = sessionStorage.getItem("freshRiffUser");
    if (userEmail) {
        document.getElementById("userEmailDisplay").textContent = userEmail;
    }
    const todayStr = toLocalDateInputValue(new Date());
    const clientPayInput = document.getElementById("clientPaymentDate");
    const payDateInput = document.getElementById("paymentDate");
    if (clientPayInput) clientPayInput.value = todayStr;
    if (payDateInput) payDateInput.value = todayStr;
}

function logout() {
    if (confirm("¿Cerrar sesión?")) {
        if (unsubscribe) unsubscribe();
        sessionStorage.removeItem("freshRiffAuth");
        sessionStorage.removeItem("freshRiffUser");
        location.reload();
    }
}

function generateUniquePIN(customPin) {
    if (customPin && customPin.length === 4 && /^\d{4}$/.test(customPin)) {
        if (!appData.clients.some((c) => c.pin === customPin)) return customPin;
        alert("El PIN personalizado ya está en uso. Se generará uno automático.");
    }
    let pin;
    do {
        pin = Math.floor(1000 + Math.random() * 9000).toString();
    } while (appData.clients.some((c) => c.pin === pin));
    return pin;
}

// =========================================================
// Finanzas Helpers
// =========================================================

function isPaymentInMonth(paymentDateStr, month, year) {
    if (!paymentDateStr) return false;
    const paymentDate = parseLocalDate(paymentDateStr);
    if (isNaN(paymentDate.getTime())) return false;
    return paymentDate.getMonth() === month && paymentDate.getFullYear() === year;
}

function isPaymentInSelectedMonth(paymentDateStr) {
    return isPaymentInMonth(paymentDateStr, selectedMonth, selectedYear);
}

function calculateMonthlyIncome(month, year) {
    let total = 0;
    appData.clients.forEach((client) => {
        if (isPaymentInMonth(client.paymentDate, month, year)) {
            total += client.totalPaid || 0;
        }
    });
    return total;
}

function calculateMonthlyCosts() {
    return appData.accounts.reduce((sum, acc) => sum + (acc.cost || 0), 0);
}

function generateMonthSelector() {
    const container = document.getElementById("monthSelector");
    if (!container) return;
    container.innerHTML = "";
    const currentDate = new Date();
    const currentMonth = currentDate.getMonth();
    const currentYear = currentDate.getFullYear();

    for (let i = -1; i <= 3; i++) {
        const date = new Date(currentYear, currentMonth + i, 1);
        const month = date.getMonth();
        const year = date.getFullYear();
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "month-btn" + (month === selectedMonth && year === selectedYear ? " active" : "");
        btn.textContent = `${MONTH_NAMES[month]} ${year}`;
        btn.onclick = function () {
            selectedMonth = month;
            selectedYear = year;
            generateMonthSelector();
            updateFinanceView();
        };
        container.appendChild(btn);
    }
}

// =========================================================
// Navegación y Modales
// =========================================================

function showSection(sectionId) {
    document.querySelectorAll(".section").forEach((s) => s.classList.remove("active"));
    document.querySelectorAll(".nav-tab").forEach((t) => t.classList.remove("active"));

    const targetSection = document.getElementById(sectionId);
    if (targetSection) targetSection.classList.add("active");

    const targetTab = document.querySelector(`.nav-tab[data-section="${sectionId}"]`);
    if (targetTab) targetTab.classList.add("active");

    if (sectionId === "clients") renderClients();
    if (sectionId === "inactiveClients") renderInactiveClients();
    if (sectionId === "accounts") renderAccounts();
    if (sectionId === "payments") updateFinanceView();
    if (sectionId === "platformsCatalog") renderCustomPlatformsCatalog();
    if (sectionId === "promos") renderPromosSection();
}

function showClientInClientsSection(pin) {
    showSection("clients");
    const searchInput = document.getElementById("clientSearch");
    if (!searchInput) return;
    searchInput.value = pin;
    searchClients();

    const resultsDiv = document.getElementById("searchResults");
    if (resultsDiv) resultsDiv.scrollIntoView({ behavior: "smooth", block: "start" });
}

function openModal(modalId) {
    const modal = document.getElementById(modalId);
    if (!modal) return;
    modal.classList.add("active");
    if (modalId === "accountModal") {
        populatePlatformSelect();
        resetAccountForm();
    } else if (modalId === "addClientModal") {
        resetClientForm();
        updatePlatformSelection();
    }
}

function closeModal(modalId) {
    const modal = document.getElementById(modalId);
    if (modal) modal.classList.remove("active");
}

function resetAccountForm() {
    const form = document.getElementById("accountForm");
    if (form) form.reset();
    const deviceContainer = document.getElementById("deviceTypeContainer");
    const deviceSelect = document.getElementById("accDeviceType");
    if (deviceContainer) deviceContainer.style.display = "none";
    if (deviceSelect) {
        deviceSelect.required = false;
        deviceSelect.value = "";
    }
}

function resetClientForm() {
    const clientForm = document.getElementById("clientForm");
    const regResult = document.getElementById("registrationResult");
    const priceSummary = document.getElementById("priceSummary");
    const paymentDate = document.getElementById("clientPaymentDate");

    if (clientForm) {
        clientForm.reset();
        clientForm.style.display = "block";
    }
    if (regResult) regResult.style.display = "none";
    if (priceSummary) priceSummary.style.display = "none";
    if (paymentDate) paymentDate.value = toLocalDateInputValue(new Date());

    currentCart = [];
    initSelectedPromosForContext(addClientSelectedPromos, null, true);
    renderDynamicDiscountInfoBox();
    renderPromoToggleStrip("addClientPromosBar", null, true, addClientSelectedPromos, "toggleAddClientPromo");
    updatePlatformSelection();
}

function prefillAccountDefaults(platform, deviceType) {
    const priceInput = document.getElementById("accPrice");
    const costInput = document.getElementById("accCost");
    if (!priceInput || !costInput) return;

    const defaults = getPlatformDefaults(platform, deviceType);
    if (defaults) {
        if (defaults.price != null) priceInput.value = defaults.price;
        if (defaults.cost != null) costInput.value = defaults.cost;
        return;
    }

    const matching = appData.accounts.filter((a) =>
        a.platform === platform && (!platformHasSubtypes(platform) || a.deviceType === deviceType)
    );
    if (matching.length > 0) {
        priceInput.value = matching[0].pricePerProfile;
        costInput.value = matching[0].cost;
    }
}

function handlePlatformChange() {
    const platform = document.getElementById("accPlatform").value;
    const deviceContainer = document.getElementById("deviceTypeContainer");
    const deviceSelect = document.getElementById("accDeviceType");
    const deviceLabel = document.getElementById("deviceTypeLabel");

    if (platformHasSubtypes(platform)) {
        if (deviceContainer) deviceContainer.style.display = "block";
        if (deviceLabel) deviceLabel.textContent = `Tipo/Categoría de ${platform}`;
        if (deviceSelect) {
            deviceSelect.required = true;
            const options = Object.entries(PLATFORM_CONFIG[platform].subtypes)
                .map(([name, info]) => `<option value="${name}">${name} (${info.profiles} perfiles)</option>`)
                .join("");
            deviceSelect.innerHTML = `<option value="">Selecciona el tipo...</option>${options}`;
        }
    } else {
        if (deviceContainer) deviceContainer.style.display = "none";
        if (deviceSelect) {
            deviceSelect.required = false;
            deviceSelect.value = "";
        }
        if (platform) prefillAccountDefaults(platform, null);
    }
}

function validateDeviceType() {
    const platform = document.getElementById("accPlatform").value;
    const deviceType = document.getElementById("accDeviceType").value;
    const container = document.getElementById("deviceTypeContainer");
    if (deviceType && container) {
        container.style.borderColor = "rgba(244, 63, 94, 0.55)";
        prefillAccountDefaults(platform, deviceType);
    }
}

// =========================================================
// Centro Global de Plataformas (Precios, Costos, Logos, Borrado de Fábrica)
// =========================================================

function populatePlatformSelect() {
    const select = document.getElementById("accPlatform");
    if (!select) return;
    const previousValue = select.value;

    select.innerHTML = '<option value="">Selecciona una plataforma...</option>';

    getVisibleBuiltinPlatformNames().forEach((name) => {
        const opt = document.createElement("option");
        opt.value = name;
        opt.textContent = name;
        select.appendChild(opt);
    });

    const customPlatforms = appData.customPlatforms || [];
    if (customPlatforms.length > 0) {
        const group = document.createElement("optgroup");
        group.label = "🧩 Plataformas Agregadas";
        customPlatforms.forEach((cp) => {
            const opt = document.createElement("option");
            opt.value = cp.name;
            opt.textContent = `${cp.icon || "📺"} ${cp.name} (${cp.profiles} perfiles)`;
            group.appendChild(opt);
        });
        select.appendChild(group);
    }

    if (previousValue && Array.from(select.options).some((o) => o.value === previousValue)) {
        select.value = previousValue;
    }
}

function setCatalogFilter(filter) {
    catalogFilter = filter;
    document.querySelectorAll("#catalogFilterTabs .platform-filter-btn").forEach((btn) => {
        btn.classList.toggle("active", btn.dataset.catalogFilter === filter);
    });
    renderCustomPlatformsCatalog();
}

function analyzeAccountPricing(accounts, platform, subtype) {
    const defaults = getPlatformDefaults(platform, subtype);
    if (!accounts || accounts.length === 0) {
        return {
            count: 0,
            priceVal: defaults && defaults.price != null ? Number(defaults.price).toFixed(2) : "",
            pricePlaceholder: "0.00",
            priceMixed: false,
            costVal: defaults && defaults.cost != null ? Number(defaults.cost).toFixed(2) : "",
            costPlaceholder: "0.00",
            costMixed: false,
        };
    }

    const prices = accounts.map((a) => Number(a.pricePerProfile || 0));
    const costs = accounts.map((a) => Number(a.cost || 0));
    const uniquePrices = [...new Set(prices.map((v) => v.toFixed(2)))];
    const uniqueCosts = [...new Set(costs.map((v) => v.toFixed(2)))];

    const priceMixed = uniquePrices.length > 1;
    const costMixed = uniqueCosts.length > 1;

    return {
        count: accounts.length,
        priceVal: priceMixed ? "" : uniquePrices[0],
        pricePlaceholder: priceMixed ? `Varios ($${Math.min(...prices).toFixed(0)}–$${Math.max(...prices).toFixed(0)})` : "0.00",
        priceMixed,
        costVal: costMixed ? "" : uniqueCosts[0],
        costPlaceholder: costMixed ? `Varios ($${Math.min(...costs).toFixed(0)}–$${Math.max(...costs).toFixed(0)})` : "0.00",
        costMixed,
    };
}

function buildGlobalPricingRowHtml(platformName, subtype, accounts) {
    const stats = analyzeAccountPricing(accounts, platformName, subtype);
    const safePlatform = escapeAttr(platformName);
    const safeSubtype = escapeAttr(subtype || "");
    const btnLabel = stats.count > 0
        ? `💾 Aplicar a ${stats.count} cuenta${stats.count === 1 ? "" : "s"}`
        : "💾 Guardar por defecto";

    return `
        <div class="global-subtype-row">
            ${subtype ? `
            <div class="global-subtype-header">
                <span class="platform-subtype">${subtype}</span>
                <small style="color: var(--text-muted);">${stats.count} cuenta${stats.count === 1 ? "" : "s"}</small>
            </div>
            ` : ""}
            <div class="global-price-inputs">
                <div>
                    <label>Precio / Perfil ($)</label>
                    <input type="number" step="0.01" class="global-price-input" value="${stats.priceVal}" placeholder="${stats.pricePlaceholder}" />
                    ${stats.priceMixed ? `<span class="mixed-hint">⚠️ Distintos entre cuentas</span>` : ""}
                </div>
                <div>
                    <label>Costo Mensual ($)</label>
                    <input type="number" step="0.01" class="global-cost-input" value="${stats.costVal}" placeholder="${stats.costPlaceholder}" style="border-color: rgba(244, 63, 94, 0.35);" />
                    ${stats.costMixed ? `<span class="mixed-hint">⚠️ Distintos entre cuentas</span>` : ""}
                </div>
            </div>
            <button type="button" class="btn btn-primary" style="width: 100%; padding: 8px 12px; font-size: 12px;"
                onclick="applyGlobalPlatformPricing(this, '${safePlatform}', '${safeSubtype}')">
                ${btnLabel}
            </button>
        </div>
    `;
}

function applyGlobalPlatformPricing(btn, platformName, subtype) {
    const row = btn.closest(".global-subtype-row");
    if (!row) return;

    const priceStr = row.querySelector(".global-price-input").value.trim();
    const costStr = row.querySelector(".global-cost-input").value.trim();

    if (priceStr === "" && costStr === "") {
        alert("⚠️ Ingresá al menos un valor (Precio por Perfil o Costo Mensual) para aplicar.");
        return;
    }

    const newPrice = priceStr !== "" ? parseFloat(priceStr) : null;
    const newCost = costStr !== "" ? parseFloat(costStr) : null;

    if ((newPrice !== null && (isNaN(newPrice) || newPrice < 0)) || (newCost !== null && (isNaN(newCost) || newCost < 0))) {
        alert("⚠️ Ingresá valores numéricos válidos.");
        return;
    }

    const matchingAccounts = appData.accounts.filter((a) =>
        a.platform === platformName && (!platformHasSubtypes(platformName) || a.deviceType === subtype)
    );

    const label = subtype ? `${platformName} (${subtype})` : platformName;

    if (matchingAccounts.length > 0) {
        const changes = [];
        if (newPrice !== null) changes.push(`• Precio por perfil → $${newPrice.toFixed(2)}`);
        else changes.push("• Precio por perfil → sin cambios");
        if (newCost !== null) changes.push(`• Costo mensual → $${newCost.toFixed(2)}`);
        else changes.push("• Costo mensual → sin cambios");

        if (!confirm(`💲 Actualizar de forma global en ${label}:\n\n${changes.join("\n")}\n\nSe aplicará a las ${matchingAccounts.length} cuenta(s) existentes y como valor por defecto para nuevas.\n\n¿Confirmar?`)) {
            return;
        }

        matchingAccounts.forEach((acc) => {
            if (newPrice !== null) acc.pricePerProfile = newPrice;
            if (newCost !== null) acc.cost = newCost;
        });
    }

    if (!appData.platformDefaults) appData.platformDefaults = {};
    const key = getPlatformDefaultKey(platformName, subtype || null);
    const prev = appData.platformDefaults[key] || {};
    appData.platformDefaults[key] = {
        price: newPrice !== null ? newPrice : (prev.price != null ? prev.price : null),
        cost: newCost !== null ? newCost : (prev.cost != null ? prev.cost : null),
    };

    const cp = (appData.customPlatforms || []).find((p) => p.name === platformName);
    if (cp) {
        if (newPrice !== null) cp.defaultPrice = newPrice;
        if (newCost !== null) cp.defaultCost = newCost;
    }

    saveData().then(() => {
        updateAllViews();
        const msg = matchingAccounts.length > 0
            ? `✅ ${label}: actualizado en ${matchingAccounts.length} cuenta(s)`
            : `✅ ${label}: valores por defecto guardados`;
        showNotification(msg, "success");
    });
}

function deleteBuiltinPlatform(platformName) {
    const accounts = appData.accounts.filter((a) => a.platform === platformName);
    const occupied = accounts.reduce((sum, a) => sum + a.profiles.filter((p) => p.occupied).length, 0);

    if (occupied > 0) {
        alert(`⚠️ No podés eliminar "${platformName}" porque tiene ${occupied} perfil(es) ocupado(s) por clientes activos.`);
        return;
    }

    const msg = accounts.length > 0
        ? `¿Eliminar "${platformName}" junto con sus ${accounts.length} cuenta(s) vacía(s)?\n\nPodrás restaurar la plataforma desde "↩️ Restaurar eliminadas" si la necesitás más adelante.`
        : `¿Eliminar la plataforma de fábrica "${platformName}" del catálogo?\n\nPodrás restaurarla cuando quieras desde "↩️ Restaurar eliminadas".`;

    if (!confirm(msg)) return;

    if (accounts.length > 0) {
        appData.accounts = appData.accounts.filter((a) => a.platform !== platformName);
    }

    if (!Array.isArray(appData.hiddenBuiltinPlatforms)) appData.hiddenBuiltinPlatforms = [];
    if (!appData.hiddenBuiltinPlatforms.includes(platformName)) {
        appData.hiddenBuiltinPlatforms.push(platformName);
    }

    saveData().then(() => {
        updateAllViews();
        showNotification(`🗑️ Plataforma "${platformName}" eliminada del catálogo`, "info");
    });
}

function openRestoreBuiltinsModal() {
    const hidden = appData.hiddenBuiltinPlatforms || [];
    const list = document.getElementById("restoreBuiltinsList");
    if (!list) return;

    if (hidden.length === 0) {
        list.innerHTML = '<p style="color: var(--text-muted); font-size: 13px;">No hay plataformas eliminadas.</p>';
    } else {
        list.innerHTML = hidden.map((name) => {
            const safeName = escapeAttr(name);
            return `
                <div class="restore-item-row">
                    <div style="display: flex; align-items: center; gap: 10px;">
                        <span>${platformIconInline(name, 22)}</span>
                        <strong>${name}</strong>
                    </div>
                    <button type="button" class="btn btn-success" style="padding: 6px 12px; font-size: 12px;" onclick="restoreBuiltinPlatform('${safeName}')">
                        ↩️ Restaurar
                    </button>
                </div>
            `;
        }).join("");
    }

    openModal("restoreBuiltinsModal");
}

function restoreBuiltinPlatform(platformName) {
    appData.hiddenBuiltinPlatforms = (appData.hiddenBuiltinPlatforms || []).filter((n) => n !== platformName);
    saveData().then(() => {
        updateAllViews();
        if ((appData.hiddenBuiltinPlatforms || []).length === 0) {
            closeModal("restoreBuiltinsModal");
        } else {
            openRestoreBuiltinsModal();
        }
        showNotification(`✅ Plataforma "${platformName}" restaurada`, "success");
    });
}

function deleteCustomPlatformById(id) {
    const cp = (appData.customPlatforms || []).find((p) => p.id === id);
    if (!cp) return;

    const accounts = appData.accounts.filter((a) => a.platform === cp.name);
    const occupied = accounts.reduce((sum, a) => sum + a.profiles.filter((p) => p.occupied).length, 0);

    if (occupied > 0) {
        alert(`⚠️ No podés eliminar "${cp.name}" porque tiene ${occupied} perfil(es) ocupado(s) por clientes activos.`);
        return;
    }

    const msg = accounts.length > 0
        ? `¿Eliminar "${cp.name}" y sus ${accounts.length} cuenta(s) vacía(s) permanentemente?`
        : `¿Eliminar la plataforma "${cp.name}" del catálogo?`;

    if (!confirm(msg)) return;

    if (accounts.length > 0) {
        appData.accounts = appData.accounts.filter((a) => a.platform !== cp.name);
    }

    appData.customPlatforms = appData.customPlatforms.filter((p) => p.id !== id);
    if (appData.platformLogos && appData.platformLogos[cp.name]) delete appData.platformLogos[cp.name];
    if (appData.platformDefaults && appData.platformDefaults[cp.name]) delete appData.platformDefaults[cp.name];
    rebuildPlatformConfig();

    saveData().then(() => {
        closeModal("editPlatformCatalogModal");
        updateAllViews();
        showNotification(`✅ Plataforma "${cp.name}" eliminada`, "success");
    });
}

function renderCustomPlatformsCatalog() {
    const grid = document.getElementById("customPlatformsGrid");
    if (!grid) return;

    // Botón restaurar eliminadas
    const hiddenBuiltins = appData.hiddenBuiltinPlatforms || [];
    const restoreBtn = document.getElementById("restoreBuiltinsBtn");
    const hiddenCountEl = document.getElementById("hiddenBuiltinsCount");
    if (restoreBtn && hiddenCountEl) {
        hiddenCountEl.textContent = hiddenBuiltins.length;
        restoreBtn.style.display = hiddenBuiltins.length > 0 ? "inline-flex" : "none";
    }

    const allPlatforms = [
        ...getVisibleBuiltinPlatformNames().map((name) => ({
            name,
            isCustom: false,
            config: getPlatformConfig(name),
            customObj: null,
        })),
        ...(appData.customPlatforms || []).map((cp) => ({
            name: cp.name,
            isCustom: true,
            config: getPlatformConfig(cp.name),
            customObj: cp,
        })),
    ];

    const filtered = allPlatforms
        .map((item) => {
            const accounts = appData.accounts.filter((a) => a.platform === item.name);
            return { ...item, accounts };
        })
        .filter((item) => {
            if (catalogFilter === "withAccounts") return item.accounts.length > 0;
            if (catalogFilter === "builtin") return !item.isCustom;
            if (catalogFilter === "custom") return item.isCustom;
            return true;
        })
        .sort((a, b) => {
            if ((b.accounts.length > 0) !== (a.accounts.length > 0)) {
                return b.accounts.length > 0 ? 1 : -1;
            }
            return a.name.localeCompare(b.name);
        });

    if (filtered.length === 0) {
        grid.innerHTML = `
            <div class="empty-state" style="grid-column: 1 / -1;">
                <div class="empty-state-icon">🧩</div>
                <p>No hay plataformas que coincidan con este filtro.</p>
            </div>`;
        return;
    }

    grid.innerHTML = "";
    filtered.forEach((item) => {
        const { name, isCustom, config, customObj, accounts } = item;
        const totalProfiles = accounts.reduce((sum, a) => sum + a.maxProfiles, 0);
        const occupiedProfiles = accounts.reduce((sum, a) => sum + a.profiles.filter((p) => p.occupied).length, 0);
        const freeProfiles = accounts.reduce((sum, a) => sum + a.profiles.filter(isProfileSellable).length, 0);
        const canDelete = occupiedProfiles === 0;
        const safeName = escapeAttr(name);

        const profilesSubtitle = platformHasSubtypes(name)
            ? Object.entries(config.subtypes).map(([st, info]) => `${st}: ${info.profiles}`).join(" • ")
            : `${config.profiles} perfiles/cuenta`;

        let pricingHtml = "";
        if (platformHasSubtypes(name)) {
            pricingHtml = Object.keys(config.subtypes)
                .map((st) => {
                    const stAccounts = accounts.filter((a) => a.deviceType === st);
                    return buildGlobalPricingRowHtml(name, st, stAccounts);
                })
                .join("");
        } else {
            pricingHtml = buildGlobalPricingRowHtml(name, null, accounts);
        }

        // Click directo en el logo para cambiar imagen (fábrica) o editar (personalizada), sin íconos pequeños en la esquina superior derecha
        const iconClickAttrs = isCustom
            ? `onclick="editCustomPlatform(${customObj.id})" title="Click para editar plataforma o cambiar logo"`
            : `onclick="openBuiltinLogoModal('${safeName}')" title="Click para cambiar logo de ${safeName}"`;

        const card = document.createElement("div");
        card.className = "platform-card";
        card.innerHTML = `
            <div class="platform-header">
                <div class="platform-name">
                    ${platformIconHtml(config, name, iconClickAttrs)}
                    <div>
                        <div style="display: flex; align-items: center; gap: 7px; flex-wrap: wrap;">
                            <span>${name}</span>
                            <span class="platform-origin-badge ${isCustom ? "origin-custom" : "origin-builtin"}">${isCustom ? "Propia" : "Fábrica"}</span>
                        </div>
                        <div style="font-size: 11.5px; color: var(--text-muted); font-weight: 500; margin-top: 2px;">${profilesSubtitle}</div>
                    </div>
                </div>
            </div>

            <div style="font-size: 12.5px; color: var(--text-secondary); display: flex; justify-content: space-between; gap: 8px; flex-wrap: wrap;">
                ${accounts.length > 0
                    ? `<span>📺 <strong>${accounts.length}</strong> cuenta${accounts.length === 1 ? "" : "s"} • ${occupiedProfiles}/${totalProfiles} ocupados</span>
                       <span style="color: ${freeProfiles > 0 ? "#34d399" : "#fb7185"}; font-weight: 700;">${freeProfiles} libres</span>`
                    : `<span style="color: var(--text-muted);">Sin cuentas registradas aún</span>`}
            </div>

            <div class="global-price-box">
                ${pricingHtml}
            </div>

            <div class="platform-card-footer">
                <button type="button" class="btn btn-ghost" style="flex: 1; font-size: 12px; padding: 8px;" onclick="goToAccountsWithPlatform('${safeName}')">
                    + Registrar cuenta
                </button>
                ${isCustom ? `<button type="button" class="btn btn-secondary btn-icon" onclick="editCustomPlatform(${customObj.id})" title="Editar plataforma">✏️</button>` : ""}
                ${canDelete ? `<button type="button" class="btn btn-danger btn-icon" onclick="${isCustom ? `deleteCustomPlatformById(${customObj.id})` : `deleteBuiltinPlatform('${safeName}')`}" title="Eliminar plataforma (sin clientes activos)">🗑️</button>` : ""}
            </div>
        `;
        grid.appendChild(card);
    });
}

function goToAccountsWithPlatform(platformName) {
    showSection("accounts");
    openModal("accountModal");
    const select = document.getElementById("accPlatform");
    if (select) {
        select.value = platformName;
        handlePlatformChange();
    }
}

document.getElementById("newPlatformForm").addEventListener("submit", function (e) {
    e.preventDefault();

    const name = document.getElementById("newPlatformName").value.trim();
    const profiles = parseInt(document.getElementById("newPlatformProfiles").value, 10);
    const icon = document.getElementById("newPlatformIcon").value.trim();
    const colorHex = document.getElementById("newPlatformColor").value;
    const priceStr = document.getElementById("newPlatformPrice").value;
    const costStr = document.getElementById("newPlatformCost").value;

    if (!name) {
        alert("⚠️ Ingresá un nombre para la plataforma");
        return;
    }

    const allNames = [...BUILTIN_PLATFORM_NAMES, ...(appData.customPlatforms || []).map((cp) => cp.name)];
    if (allNames.some((n) => n.toLowerCase() === name.toLowerCase())) {
        alert(`⚠️ Ya existe una plataforma llamada "${name}" (si era de fábrica y la borraste, podés restaurarla desde "↩️ Restaurar eliminadas").`);
        return;
    }

    if (!profiles || profiles < 1) {
        alert("⚠️ La cantidad de perfiles debe ser mayor a 0");
        return;
    }

    const defaultPrice = priceStr !== "" ? parseFloat(priceStr) : null;
    const defaultCost = costStr !== "" ? parseFloat(costStr) : null;

    if (!appData.customPlatforms) appData.customPlatforms = [];
    appData.customPlatforms.push({
        id: Date.now(),
        name,
        profiles,
        icon: icon || "📺",
        colorClass: "custom-platform",
        colorHex: colorHex || "#3b82f6",
        defaultPrice,
        defaultCost,
    });

    if (defaultPrice !== null || defaultCost !== null) {
        if (!appData.platformDefaults) appData.platformDefaults = {};
        appData.platformDefaults[name] = { price: defaultPrice, cost: defaultCost };
    }

    if (pendingNewPlatformLogo) {
        if (!appData.platformLogos) appData.platformLogos = {};
        appData.platformLogos[name] = pendingNewPlatformLogo;
    }

    rebuildPlatformConfig();

    saveData().then(() => {
        closeModal("newPlatformModal");
        document.getElementById("newPlatformForm").reset();
        document.getElementById("newPlatformColor").value = "#3b82f6";
        pendingNewPlatformLogo = null;
        const wrap = document.getElementById("newPlatformLogoPreviewWrap");
        if (wrap) wrap.style.display = "none";
        updateAllViews();
        showNotification(`✅ Plataforma "${name}" agregada correctamente.`, "success");
    });
});

function editCustomPlatform(id) {
    const cp = (appData.customPlatforms || []).find((p) => p.id === id);
    if (!cp) return;

    document.getElementById("editPlatformCatalogId").value = cp.id;
    document.getElementById("editPlatformCatalogName").value = cp.name;
    document.getElementById("editPlatformCatalogProfiles").value = cp.profiles;
    document.getElementById("editPlatformCatalogIcon").value = cp.icon || "";
    document.getElementById("editPlatformCatalogColor").value = cp.colorHex || "#3b82f6";
    document.getElementById("editPlatformCatalogPrice").value = cp.defaultPrice != null ? cp.defaultPrice : "";
    document.getElementById("editPlatformCatalogCost").value = cp.defaultCost != null ? cp.defaultCost : "";

    pendingEditPlatformLogo = null;
    const fileInput = document.getElementById("editPlatformCatalogLogoFile");
    if (fileInput) fileInput.value = "";
    const preview = document.getElementById("editPlatformCatalogLogoPreview");
    const wrap = document.getElementById("editPlatformCatalogLogoPreviewWrap");
    const existingLogo = getPlatformLogo(cp.name);
    if (existingLogo && preview && wrap) {
        preview.src = existingLogo;
        wrap.style.display = "flex";
    } else if (wrap) {
        wrap.style.display = "none";
    }

    openModal("editPlatformCatalogModal");
}

document.getElementById("editPlatformCatalogForm").addEventListener("submit", function (e) {
    e.preventDefault();

    const id = parseInt(document.getElementById("editPlatformCatalogId").value, 10);
    const cp = (appData.customPlatforms || []).find((p) => p.id === id);
    if (!cp) return;

    const newName = document.getElementById("editPlatformCatalogName").value.trim();
    const newProfiles = parseInt(document.getElementById("editPlatformCatalogProfiles").value, 10);
    const priceStr = document.getElementById("editPlatformCatalogPrice").value;
    const costStr = document.getElementById("editPlatformCatalogCost").value;

    if (!newName) {
        alert("⚠️ Ingresá un nombre para la plataforma");
        return;
    }

    const allOtherNames = [
        ...BUILTIN_PLATFORM_NAMES,
        ...(appData.customPlatforms || []).filter((p) => p.id !== id).map((p) => p.name),
    ];
    if (allOtherNames.some((n) => n.toLowerCase() === newName.toLowerCase())) {
        alert(`⚠️ Ya existe otra plataforma llamada "${newName}"`);
        return;
    }

    const oldName = cp.name;
    const nameChanged = oldName !== newName;

    cp.name = newName;
    cp.profiles = newProfiles;
    cp.icon = document.getElementById("editPlatformCatalogIcon").value.trim() || "📺";
    cp.colorHex = document.getElementById("editPlatformCatalogColor").value;
    cp.defaultPrice = priceStr !== "" ? parseFloat(priceStr) : null;
    cp.defaultCost = costStr !== "" ? parseFloat(costStr) : null;

    if (!appData.platformDefaults) appData.platformDefaults = {};
    if (nameChanged && appData.platformDefaults[oldName]) {
        appData.platformDefaults[newName] = appData.platformDefaults[oldName];
        delete appData.platformDefaults[oldName];
    }
    if (cp.defaultPrice !== null || cp.defaultCost !== null) {
        appData.platformDefaults[newName] = { price: cp.defaultPrice, cost: cp.defaultCost };
    }

    if (nameChanged) {
        appData.accounts.forEach((acc) => {
            if (acc.platform === oldName) acc.platform = newName;
        });
        appData.clients.forEach((client) => {
            (client.assignments || []).forEach((ass) => {
                if (ass.platform === oldName) ass.platform = newName;
            });
            if (Array.isArray(client.platformHistory)) {
                client.platformHistory = client.platformHistory.map((p) => (p === oldName ? newName : p));
            }
        });
        (appData.promos || []).forEach((pr) => {
            if (Array.isArray(pr.platforms)) {
                pr.platforms = pr.platforms.map((p) => (p === oldName ? newName : p));
            }
        });
    }

    if (!appData.platformLogos) appData.platformLogos = {};
    if (pendingEditPlatformLogo === "") {
        delete appData.platformLogos[oldName];
    } else if (pendingEditPlatformLogo) {
        if (nameChanged) delete appData.platformLogos[oldName];
        appData.platformLogos[newName] = pendingEditPlatformLogo;
    } else if (nameChanged && appData.platformLogos[oldName]) {
        appData.platformLogos[newName] = appData.platformLogos[oldName];
        delete appData.platformLogos[oldName];
    }

    rebuildPlatformConfig();

    saveData().then(() => {
        closeModal("editPlatformCatalogModal");
        pendingEditPlatformLogo = null;
        updateAllViews();
        showNotification("✅ Plataforma actualizada correctamente", "success");
    });
});

function deleteCustomPlatform() {
    const id = parseInt(document.getElementById("editPlatformCatalogId").value, 10);
    if (id) deleteCustomPlatformById(id);
}

// =========================================================
// Gestión de Cuentas (Optimizada y Compacta)
// =========================================================

document.getElementById("accountForm").addEventListener("submit", function (e) {
    e.preventDefault();
    const platform = document.getElementById("accPlatform").value;
    let deviceType = "Todos";
    let maxProfiles;

    if (platformHasSubtypes(platform)) {
        deviceType = document.getElementById("accDeviceType").value;
        if (!deviceType) {
            alert(`⚠️ Debes seleccionar el tipo/categoría para ${platform}`);
            return;
        }
        maxProfiles = PLATFORM_CONFIG[platform].subtypes[deviceType].profiles;
    } else {
        maxProfiles = getPlatformConfig(platform).profiles;
    }

    const newAccount = {
        id: Date.now(),
        platform,
        deviceType,
        email: document.getElementById("accEmail").value.trim(),
        password: document.getElementById("accPassword").value,
        maxProfiles,
        cost: parseFloat(document.getElementById("accCost").value),
        pricePerProfile: parseFloat(document.getElementById("accPrice").value),
        nextPayment: document.getElementById("accNextPayment").value,
        profiles: Array(maxProfiles).fill(null).map((_, i) => {
            const wildcardCount = getWildcardCountFor(platform, deviceType);
            return {
                number: i + 1,
                occupied: false,
                clientId: null,
                expiryDate: null,
                blocked: false,
                wildcard: i >= maxProfiles - wildcardCount,
            };
        }),
    };

    appData.accounts.push(newAccount);
    saveData().then(() => {
        closeModal("accountModal");
        updateAllViews();
        showNotification(`✅ Cuenta de ${platform} registrada exitosamente`, "success");
    });
});

function editAccount(id) {
    const account = appData.accounts.find((a) => a.id === id);
    if (!account) return;

    document.getElementById("editAccId").value = id;
    document.getElementById("editAccPlatform").value = account.platform;
    document.getElementById("editAccEmail").value = account.email;
    document.getElementById("editAccPassword").value = account.password;
    document.getElementById("editAccPrice").value = account.pricePerProfile;
    document.getElementById("editAccCost").value = account.cost;
    document.getElementById("editAccNextPayment").value = account.nextPayment;

    const deviceGroup = document.getElementById("editDeviceTypeGroup");
    if (platformHasSubtypes(account.platform)) {
        if (deviceGroup) deviceGroup.style.display = "block";
        document.getElementById("editAccDeviceType").value = account.deviceType;
    } else {
        if (deviceGroup) deviceGroup.style.display = "none";
    }

    openModal("editAccountModal");
}

document.getElementById("editAccountForm").addEventListener("submit", function (e) {
    e.preventDefault();
    const id = parseInt(document.getElementById("editAccId").value, 10);
    const account = appData.accounts.find((a) => a.id === id);

    if (account) {
        const oldEmail = account.email;
        const oldPassword = account.password;
        const newEmail = document.getElementById("editAccEmail").value.trim();
        const newPassword = document.getElementById("editAccPassword").value;

        account.email = newEmail;
        account.password = newPassword;
        account.pricePerProfile = parseFloat(document.getElementById("editAccPrice").value);
        account.cost = parseFloat(document.getElementById("editAccCost").value);
        account.nextPayment = document.getElementById("editAccNextPayment").value;

        const emailChanged = newEmail !== oldEmail;
        const passwordChanged = newPassword !== oldPassword;
        let clientsUpdated = 0;

        if (emailChanged || passwordChanged) {
            appData.clients.forEach((client) => {
                (client.assignments || []).forEach((ass) => {
                    if (ass.accountEmail === oldEmail && ass.platform === account.platform) {
                        if (platformHasSubtypes(account.platform) && ass.deviceType !== account.deviceType) return;
                        if (emailChanged) ass.accountEmail = newEmail;
                        if (passwordChanged) ass.password = newPassword;
                        clientsUpdated++;
                    }
                });
            });
        }

        saveData().then(() => {
            closeModal("editAccountModal");
            updateAllViews();
            const parts = [];
            if (emailChanged && clientsUpdated > 0) parts.push(`📧 Email actualizado en ${clientsUpdated} suscripción(es)`);
            if (passwordChanged && clientsUpdated > 0) parts.push(`🔑 Contraseña actualizada en ${clientsUpdated} suscripción(es)`);
            const msg = parts.length > 0 ? `✅ Cuenta actualizada\n${parts.join("\n")}` : "✅ Cuenta actualizada exitosamente";
            showNotification(msg, "success");
        });
    }
});

function deleteCurrentAccount() {
    const id = parseInt(document.getElementById("editAccId").value, 10);
    const account = appData.accounts.find((a) => a.id === id);
    if (!account) return;

    const hasClients = account.profiles.some((p) => p.occupied);
    if (hasClients) {
        alert("⚠️ No puedes eliminar esta cuenta porque tiene clientes activos.");
        return;
    }

    if (confirm("¿Eliminar esta cuenta permanentemente?")) {
        appData.accounts = appData.accounts.filter((a) => a.id !== id);
        saveData().then(() => {
            closeModal("editAccountModal");
            updateAllViews();
            showNotification("✅ Cuenta eliminada", "success");
        });
    }
}

function auditOrphanedProfiles() {
    const issues = [];

    appData.accounts.forEach((account) => {
        account.profiles.forEach((profile) => {
            if (!profile.occupied || !profile.clientId) return;

            const client = appData.clients.find((c) => c.pin === profile.clientId);
            const hasMatchingAssignment = !!(client && (client.assignments || []).some((ass) => {
                if (ass.platform !== account.platform) return false;
                if (platformHasSubtypes(account.platform) && ass.deviceType !== account.deviceType) return false;
                return ass.profileNumber === profile.number;
            }));

            if (!client || !hasMatchingAssignment) {
                issues.push({ account, profile });
            }
        });
    });

    return issues;
}

function reviewAndRepairAccounts() {
    const issues = auditOrphanedProfiles();

    if (issues.length === 0) {
        showNotification("✅ No se encontraron perfiles huérfanos. Todo sincronizado.", "success");
        return;
    }

    let msg = `⚠️ Se encontraron ${issues.length} perfil(es) marcados como ocupados sin una asignación real de cliente:\n\n`;
    issues.slice(0, 15).forEach(({ account, profile }) => {
        const client = appData.clients.find((c) => c.pin === profile.clientId);
        const clientLabel = client ? `${client.name} (PIN ${profile.clientId})` : `PIN ${profile.clientId} (cliente inexistente)`;
        const deviceLabel = platformHasSubtypes(account.platform) ? ` (${account.deviceType})` : "";
        msg += `• ${account.platform}${deviceLabel} — ${account.email} — Perfil #${profile.number} — ocupado por ${clientLabel}\n`;
    });
    if (issues.length > 15) msg += `... y ${issues.length - 15} más\n`;
    msg += "\n¿Liberar estos perfiles ahora? Esto NO borra ni modifica datos de los clientes, solo libera el cupo en 📺 Cuentas.";

    if (!confirm(msg)) return;

    issues.forEach(({ profile }) => {
        profile.occupied = false;
        profile.clientId = null;
        profile.expiryDate = null;
    });

    saveData().then(() => {
        updateAllViews();
        showNotification(`✅ ${issues.length} perfil(es) liberado(s) correctamente`, "success");
    });
}

function setAccountPlatformFilter(platform) {
    accountPlatformFilter = platform;
    renderAccounts();
}

function toggleAccountsOnlyFree() {
    accountsOnlyFree = !accountsOnlyFree;
    const btn = document.getElementById("accountsOnlyFreeBtn");
    if (btn) btn.classList.toggle("active", accountsOnlyFree);
    renderAccounts();
}

function renderAccountsSummaryAndFilters() {
    const summaryBar = document.getElementById("accountsSummaryBar");
    const filtersBar = document.getElementById("accountPlatformFilters");

    const totalAccounts = appData.accounts.length;
    const totalFree = appData.accounts.reduce((s, a) => s + a.profiles.filter(isProfileSellable).length, 0);
    const totalOccupied = appData.accounts.reduce((s, a) => s + a.profiles.filter((p) => p.occupied).length, 0);
    const totalBlocked = appData.accounts.reduce((s, a) => s + a.profiles.filter((p) => !p.occupied && p.blocked).length, 0);

    if (summaryBar) {
        summaryBar.innerHTML = `
            <span class="summary-pill">📺 <strong>${totalAccounts}</strong> cuentas</span>
            <span class="summary-pill pill-success">🟢 <strong>${totalFree}</strong> libres</span>
            <span class="summary-pill pill-primary">👤 <strong>${totalOccupied}</strong> ocupados</span>
            ${totalBlocked > 0 ? `<span class="summary-pill pill-warning">🔒 <strong>${totalBlocked}</strong> sin vender</span>` : ""}
        `;
    }

    if (filtersBar) {
        const platforms = [...new Set(appData.accounts.map((a) => a.platform))].sort((a, b) => a.localeCompare(b));
        if (accountPlatformFilter !== "ALL" && !platforms.includes(accountPlatformFilter)) {
            accountPlatformFilter = "ALL";
        }
        if (platforms.length === 0) {
            filtersBar.innerHTML = "";
        } else {
            filtersBar.innerHTML = [
                `<button type="button" class="platform-filter-btn${accountPlatformFilter === "ALL" ? " active" : ""}" onclick="setAccountPlatformFilter('ALL')">Todas (${totalAccounts})</button>`,
                ...platforms.map((p) => {
                    const count = appData.accounts.filter((a) => a.platform === p).length;
                    const safeP = escapeAttr(p);
                    return `<button type="button" class="platform-filter-btn${accountPlatformFilter === p ? " active" : ""}" onclick="setAccountPlatformFilter('${safeP}')">${platformIconInline(p, 15)} ${p} (${count})</button>`;
                })
            ].join("");
        }
    }
}

function renderAccounts() {
    const grid = document.getElementById("accountsGrid");
    if (!grid) return;

    renderAccountsSummaryAndFilters();
    grid.innerHTML = "";

    const searchInput = document.getElementById("accountSearch");
    const query = searchInput ? searchInput.value.toLowerCase().trim() : "";

    const matchesAccount = (acc) => {
        if (accountPlatformFilter !== "ALL" && acc.platform !== accountPlatformFilter) return false;
        if (accountsOnlyFree && !acc.profiles.some(isProfileSellable)) return false;
        if (query) {
            const hay = `${acc.platform} ${acc.deviceType || ""} ${acc.email}`.toLowerCase();
            if (!hay.includes(query)) return false;
        }
        return true;
    };

    const groupedIds = new Set();
    const groups = [];

    appData.accounts.forEach((account) => {
        if (!platformHasSubtypes(account.platform)) return;
        let group = groups.find((g) => g.platform === account.platform && g.email === account.email);
        if (!group) {
            group = { platform: account.platform, email: account.email, accounts: [] };
            groups.push(group);
        }
        group.accounts.push(account);
        groupedIds.add(account.id);
    });

    let renderedCount = 0;

    groups.forEach((group) => {
        const filteredGroupAccounts = group.accounts.filter(matchesAccount);
        if (filteredGroupAccounts.length === 0) return;
        grid.appendChild(buildGroupedAccountCard({ ...group, accounts: filteredGroupAccounts }));
        renderedCount++;
    });

    appData.accounts.forEach((account) => {
        if (groupedIds.has(account.id)) return;
        if (!matchesAccount(account)) return;
        grid.appendChild(buildSingleAccountCard(account));
        renderedCount++;
    });

    if (renderedCount === 0) {
        grid.innerHTML = `
            <div class="empty-state" style="grid-column: 1 / -1;">
                <div class="empty-state-icon">📺</div>
                <p>${appData.accounts.length === 0 ? "Todavía no tenés cuentas registradas. Tocá '+ Nueva Cuenta' para empezar." : "Ninguna cuenta coincide con los filtros activos."}</p>
            </div>
        `;
    }
}

function buildProfileSlotsHtml(account) {
    let html = '<div class="profile-slots">';
    account.profiles.forEach((profile, idx) => {
        let className, title, clickHandler;
        if (profile.occupied) {
            const days = getDaysRemaining(profile.expiryDate);
            const status = getStatusByDays(days);
            className = status.color === "success" ? "slot-occupied-success" : status.color === "warning" ? "slot-occupied-warning" : "slot-occupied-danger";
            const daysText = days < 0 ? `Vencido hace ${Math.abs(days)} ${Math.abs(days) === 1 ? "día" : "días"}` : days === 0 ? "Vence hoy" : `${days} ${days === 1 ? "día" : "días"} restantes`;
            title = `Ocupado por PIN: ${profile.clientId} • ${daysText} (click para ver cliente)`;
            clickHandler = profile.clientId ? `onclick="showClientInClientsSection('${profile.clientId}')"` : "";
        } else if (profile.blocked) {
            className = "slot-blocked";
            title = "🔒 No se vende (click para habilitar)";
            clickHandler = `onclick="toggleProfileBlock(${account.id}, ${profile.number})"`;
        } else {
            className = "slot-available";
            title = "Disponible (click para no vender este perfil)";
            clickHandler = `onclick="toggleProfileBlock(${account.id}, ${profile.number})"`;
        }
        const wildcardClass = profile.wildcard ? " slot-wildcard" : "";
        const wildcardTitle = profile.wildcard ? " • 🔀 Comodín (puede moverse a la otra sección)" : "";
        html += `<div class="profile-slot ${className}${wildcardClass}" title="${title}${wildcardTitle}" ${clickHandler}>${idx + 1}</div>`;
    });
    html += "</div>";
    return html;
}

function buildSingleAccountCard(account) {
    const sellableProfiles = account.profiles.filter(isProfileSellable).length;
    const blockedProfiles = account.profiles.filter((p) => !p.occupied && p.blocked).length;
    const config = getPlatformConfig(account.platform);

    const card = document.createElement("div");
    card.className = "platform-card";
    card.innerHTML = `
        <div class="platform-header">
            <div class="platform-name">
                ${platformIconHtml(config, account.platform)}
                <div>
                    <div>${account.platform}</div>
                    <div style="font-size: 11.5px; color: var(--text-secondary); font-weight: 500; word-break: break-all;">${account.email}</div>
                </div>
            </div>
            <div class="action-btns">
                <button type="button" class="btn btn-secondary btn-icon" onclick="editAccount(${account.id})" title="Editar esta cuenta">✏️</button>
            </div>
        </div>
        <div style="display: flex; justify-content: space-between; font-size: 12.5px; gap: 8px; flex-wrap: wrap; margin-bottom: 4px;">
            <span class="highlight-primary" style="font-family: var(--font-mono);">💰 $${account.pricePerProfile.toFixed(2)}/perfil</span>
            <span style="color: var(--text-muted); font-family: var(--font-mono);">💸 Costo: $${account.cost.toFixed(2)}</span>
        </div>
        ${buildProfileSlotsHtml(account)}
        <div style="margin-top: 10px; padding-top: 10px; border-top: 1px solid var(--border-subtle); display: flex; justify-content: space-between; align-items: center; font-size: 11.5px; gap: 8px; flex-wrap: wrap;">
            <span style="color: var(--text-muted);">Pago: <span class="date-display">${formatDate(account.nextPayment)}</span></span>
            <div style="display: flex; gap: 5px; flex-wrap: wrap;">
                ${blockedProfiles > 0 ? `<span class="badge badge-warning">🔒 ${blockedProfiles}</span>` : ""}
                <span class="badge ${sellableProfiles > 0 ? "badge-success" : "badge-danger"}">${sellableProfiles} libres</span>
            </div>
        </div>
    `;
    return card;
}

function buildGroupedAccountCard(group) {
    const config = getPlatformConfig(group.platform);
    const subtypeOrder = Object.keys(config.subtypes || {});
    const orderedAccounts = [...group.accounts].sort(
        (a, b) => subtypeOrder.indexOf(a.deviceType) - subtypeOrder.indexOf(b.deviceType),
    );

    const card = document.createElement("div");
    card.className = "platform-card platform-card-grouped";

    let sectionsHtml = "";
    orderedAccounts.forEach((account, idx) => {
        const sellableProfiles = account.profiles.filter(isProfileSellable).length;
        const blockedProfiles = account.profiles.filter((p) => !p.occupied && p.blocked).length;
        const wildcardProfiles = account.profiles.filter((p) => p.wildcard);
        const freeWildcardCount = wildcardProfiles.filter(isProfileSellable).length;
        const hasWildcardConfig = getWildcardCountFor(account.platform, account.deviceType) > 0 || wildcardProfiles.length > 0;
        sectionsHtml += `
            <div class="account-subsection"${idx > 0 ? ' style="margin-top: 14px; padding-top: 14px; border-top: 1px dashed var(--border-strong);"' : ""}>
                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px; gap: 8px; flex-wrap: wrap;">
                    <span class="platform-subtype">${account.deviceType}</span>
                    <div style="display: flex; align-items: center; gap: 6px;">
                        <span class="highlight-primary" style="font-size: 12px; font-family: var(--font-mono);">$${account.pricePerProfile.toFixed(2)}</span>
                        <span style="font-size: 11px; color: var(--text-muted); font-family: var(--font-mono);">($${account.cost.toFixed(0)})</span>
                        ${hasWildcardConfig ? `<button type="button" class="btn btn-ghost btn-icon" onclick="moveWildcardProfile(${account.id})" title="Mover un comodín libre hacia la otra sección">🔀</button>` : ""}
                        <button type="button" class="btn btn-secondary btn-icon" onclick="editAccount(${account.id})" title="Editar cuenta">✏️</button>
                    </div>
                </div>
                ${buildProfileSlotsHtml(account)}
                <div style="margin-top: 6px; display: flex; justify-content: space-between; align-items: center; font-size: 11.5px; color: var(--text-muted); gap: 8px; flex-wrap: wrap;">
                    <span>Pago: <span class="date-display">${formatDate(account.nextPayment)}</span></span>
                    <div style="display: flex; gap: 5px; flex-wrap: wrap;">
                        ${wildcardProfiles.length > 0 ? `<span class="badge" style="background: rgba(168,85,247,0.16); color: #c084fc; border: 1px solid rgba(168,85,247,0.35);">🔀 ${freeWildcardCount}/${wildcardProfiles.length}</span>` : ""}
                        ${blockedProfiles > 0 ? `<span class="badge badge-warning">🔒 ${blockedProfiles}</span>` : ""}
                        <span class="badge ${sellableProfiles > 0 ? "badge-success" : "badge-danger"}">${sellableProfiles} libres</span>
                    </div>
                </div>
            </div>
        `;
    });

    card.innerHTML = `
        <div class="platform-header">
            <div class="platform-name">
                ${platformIconHtml(config, group.platform)}
                <div>
                    <div>${group.platform}</div>
                    <div style="font-size: 11.5px; color: var(--text-secondary); font-weight: 500; word-break: break-all;">${group.email}</div>
                </div>
            </div>
        </div>
        ${sectionsHtml}
    `;
    return card;
}

function toggleProfileBlock(accountId, profileNumber) {
    const account = appData.accounts.find((a) => a.id === accountId);
    if (!account) return;
    const profile = account.profiles.find((p) => p.number === profileNumber);
    if (!profile || profile.occupied) return;

    profile.blocked = !profile.blocked;

    saveData().then(() => {
        updateAllViews();
        showNotification(
            profile.blocked
                ? `🔒 Perfil #${profileNumber} de ${account.platform} marcado como NO disponible`
                : `🔓 Perfil #${profileNumber} de ${account.platform} vuelve a estar disponible`,
            "success"
        );
    });
}

function moveWildcardProfile(accountId) {
    const account = appData.accounts.find((a) => a.id === accountId);
    if (!account) return;

    const subtypes = Object.keys((PLATFORM_CONFIG[account.platform] || {}).subtypes || {});
    const otherDeviceType = subtypes.find((s) => s !== account.deviceType);
    if (!otherDeviceType) {
        alert("⚠️ Esta plataforma no tiene un subtipo pareja configurado.");
        return;
    }

    const freeWildcard = account.profiles.find((p) => p.wildcard && isProfileSellable(p));
    if (!freeWildcard) {
        alert(`⚠️ No hay perfiles comodín libres en ${account.deviceType} para mover. Si alguno está ocupado, esperá a que se libere.`);
        return;
    }

    const pairedAccount = appData.accounts.find(
        (a) => a.platform === account.platform && a.email === account.email && a.deviceType === otherDeviceType
    );
    if (!pairedAccount) {
        alert(`⚠️ Todavía no existe la cuenta de ${otherDeviceType} para ${account.email}. Creala primero desde "+ Nueva Cuenta" con el mismo email.`);
        return;
    }

    if (!confirm(`¿Mover un perfil comodín de ${account.deviceType} a ${otherDeviceType}?\n\n${account.email}`)) {
        return;
    }

    account.profiles = account.profiles.filter((p) => p !== freeWildcard);
    account.maxProfiles = (account.maxProfiles || account.profiles.length + 1) - 1;

    const nextNumber = pairedAccount.profiles.reduce((max, p) => Math.max(max, p.number), 0) + 1;
    pairedAccount.profiles.push({
        number: nextNumber,
        occupied: false,
        clientId: null,
        expiryDate: null,
        blocked: false,
        wildcard: true,
    });
    pairedAccount.maxProfiles = (pairedAccount.maxProfiles || pairedAccount.profiles.length - 1) + 1;

    saveData().then(() => {
        updateAllViews();
        showNotification(`✅ Comodín movido: ${account.deviceType} → ${otherDeviceType}`, "success");
    });
}

// =========================================================
// Alta de Clientes
// =========================================================

function updateDatePreview(container, durationMonths) {
    const paymentDateInput = document.getElementById("clientPaymentDate");
    if (!paymentDateInput || !paymentDateInput.value) return;

    const startDate = parseLocalDate(paymentDateInput.value);
    const endDate = calculateExpiryDate(startDate, durationMonths);
    const days = getExactDaysBetween(startDate, endDate);

    let previewDiv = container.querySelector(".date-preview");
    if (!previewDiv) {
        previewDiv = document.createElement("div");
        previewDiv.className = "date-preview";
        container.appendChild(previewDiv);
    }

    previewDiv.innerHTML = `
        <div>📅 <strong>Inicio:</strong> ${formatDate(startDate)}</div>
        <div>⏰ <strong>Vencimiento:</strong> ${formatDate(endDate)}</div>
        <div>📊 <strong>Duración:</strong> ${days} días (${durationMonths} mes${durationMonths > 1 ? "es" : ""})</div>
    `;
}

function updateAllDatePreviews() {
    document.querySelectorAll("#platformSelection .platform-pick-card").forEach((card) => {
        const select = card.querySelector(".duration-select");
        if (select) updateDatePreview(card, parseInt(select.value, 10));
    });

    const paymentDateInput = document.getElementById("clientPaymentDate");
    if (paymentDateInput && paymentDateInput.value && currentCart.length > 0) {
        const startDate = parseLocalDate(paymentDateInput.value);
        currentCart.forEach((item) => {
            const endDate = calculateExpiryDate(startDate, item.durationMonths);
            item.startDate = startDate.toISOString();
            item.endDate = endDate.toISOString();
            item.durationDays = getExactDaysBetween(startDate, endDate);
        });
        updatePriceSummary();
    }
}

function getDurationSelectOptionsHtml() {
    const settings = normalizeDiscountSettings(appData.discountSettings);
    const label3m = settings.time3mEnabled && settings.time3mPercent > 0
        ? `3 Meses (-${settings.time3mPercent}%)`
        : "3 Meses";
    return `<option value="1">1 Mes</option><option value="3">${label3m}</option>`;
}

function updatePlatformSelection() {
    const container = document.getElementById("platformSelection");
    if (!container) return;
    container.innerHTML = "";

    const availableAccounts = appData.accounts.filter((acc) => acc.profiles.some(isProfileSellable));
    if (availableAccounts.length === 0) {
        container.innerHTML = '<p style="color: var(--accent-danger);">⚠️ No hay perfiles disponibles. Primero debes registrar cuentas.</p>';
        return;
    }

    const grouped = {};
    availableAccounts.forEach((acc) => {
        const key = platformHasSubtypes(acc.platform) ? `${acc.platform} - ${acc.deviceType}` : acc.platform;
        if (!grouped[key]) grouped[key] = [];
        grouped[key].push(acc);
    });

    Object.entries(grouped).forEach(([, accounts]) => {
        const platform = accounts[0].platform;
        const deviceType = accounts[0].deviceType;
        const availableCount = accounts.reduce(
            (sum, acc) => sum + acc.profiles.filter(isProfileSellable).length,
            0,
        );
        const safePlatform = escapeAttr(platform);
        const safeDevice = escapeAttr(deviceType || "");

        const div = document.createElement("div");
        div.className = "card platform-pick-card";
        div.style.marginBottom = "14px";
        div.style.padding = "18px";
        div.innerHTML = `
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 14px;">
                <div style="display: flex; align-items: center; gap: 10px;">
                    <span style="font-size: 24px;">${platformIconInline(platform, 26)}</span>
                    <div>
                        <div style="font-weight: 700; font-size: 15.5px;">${platform}</div>
                        ${platformHasSubtypes(platform) ? `<span class="platform-subtype">${deviceType}</span>` : ""}
                    </div>
                </div>
                <span class="badge badge-success">${availableCount} disponibles</span>
            </div>
            ${accounts.length > 1 ? `
            <div class="form-group" style="margin-bottom: 12px;">
                <label style="font-size: 12px; color: var(--text-secondary);">🎯 Cuenta específica (opcional)</label>
                <select class="account-select" data-platform="${platform}" data-device="${deviceType}" onchange="onAccountSelectChange(this)">
                    <option value="">Automático (reparte entre las cuentas con cupo)</option>
                    ${accounts.map((a) => `<option value="${a.id}">${a.email} — ${a.profiles.filter(isProfileSellable).length} libres</option>`).join("")}
                </select>
            </div>
            ` : ""}
            <div style="display: flex; gap: 12px; align-items: flex-end; flex-wrap: wrap;">
                <div style="flex: 1; min-width: 130px;">
                    <label style="font-size: 12px;">Duración</label>
                    <select class="duration-select" data-platform="${platform}" data-device="${deviceType}" onchange="updatePriceSummary(); updateDatePreview(this.closest('.platform-pick-card'), parseInt(this.value, 10));">
                        ${getDurationSelectOptionsHtml()}
                    </select>
                </div>
                <div style="flex: 1; min-width: 100px;">
                    <label style="font-size: 12px;">Cantidad</label>
                    <input type="number" class="quantity-input" data-platform="${platform}" data-device="${deviceType}" value="1" min="1" max="${availableCount}" onchange="updatePriceSummary()">
                </div>
                <div>
                    <button type="button" class="btn btn-primary" onclick="addToCart(this, '${safePlatform}', '${safeDevice}', [${accounts.map((a) => a.id).join(",")}])">Agregar</button>
                </div>
            </div>
        `;
        container.appendChild(div);
        updateDatePreview(div, 1);
    });
}

function onAccountSelectChange(selectEl) {
    const card = selectEl.closest(".platform-pick-card");
    const qtyInput = card ? card.querySelector(".quantity-input") : null;
    if (!qtyInput) return;

    let max;
    if (selectEl.value) {
        const account = appData.accounts.find((a) => a.id === parseInt(selectEl.value, 10));
        max = account ? account.profiles.filter(isProfileSellable).length : 0;
    } else {
        const platform = selectEl.dataset.platform;
        const deviceType = selectEl.dataset.device;
        const accounts = appData.accounts.filter((a) =>
            a.platform === platform && (!platformHasSubtypes(platform) || a.deviceType === deviceType)
        );
        max = accounts.reduce((sum, acc) => sum + acc.profiles.filter(isProfileSellable).length, 0);
    }

    qtyInput.max = max;
    if (parseInt(qtyInput.value, 10) > max) qtyInput.value = Math.max(max, 1);
    updatePriceSummary();
}

function addToCart(btn, platform, deviceType, accountIds) {
    const container = btn.closest(".platform-pick-card");
    const accountSelect = container.querySelector(".account-select");

    let accounts = appData.accounts.filter((a) => accountIds.includes(a.id));
    if (accountSelect && accountSelect.value) {
        accounts = accounts.filter((a) => a.id === parseInt(accountSelect.value, 10));
    }

    const available = accounts.reduce(
        (sum, acc) => sum + acc.profiles.filter(isProfileSellable).length,
        0,
    );
    const durationMonths = parseInt(container.querySelector(".duration-select").value, 10);
    const quantity = parseInt(container.querySelector(".quantity-input").value, 10);

    if (quantity > available) {
        alert(`⚠️ Solo hay ${available} perfiles disponibles${accountSelect && accountSelect.value ? " en esa cuenta" : ""}`);
        return;
    }

    const paymentDateInput = document.getElementById("clientPaymentDate");
    const startDate = paymentDateInput && paymentDateInput.value ? parseLocalDate(paymentDateInput.value) : new Date();
    const endDate = calculateExpiryDate(startDate, durationMonths);
    const exactDays = getExactDaysBetween(startDate, endDate);

    currentCart.push({
        platform,
        deviceType,
        durationMonths,
        durationDays: exactDays,
        quantity,
        pricePerProfile: accounts[0].pricePerProfile,
        accountIds: accounts.map((a) => a.id),
        startDate: startDate.toISOString(),
        endDate: endDate.toISOString(),
        isRenewal: false,
    });

    updatePriceSummary();
    btn.textContent = "✓ Agregado";
    btn.disabled = true;
    btn.classList.remove("btn-primary");
    btn.classList.add("btn-success");
}

function buildCartSummaryHtml(cart, totalLabel, client, isNewClient, selectedPromoIds) {
    const result = evaluatePricing(cart, client, isNewClient, selectedPromoIds);

    // Sincronizar totales calculados de vuelta al array del carrito
    result.items.forEach((ev, idx) => {
        cart[idx].discount = ev.discount;
        cart[idx].total = ev.total;
        cart[idx].discountType = ev.discountType;
    });

    let html = "";
    result.items.forEach((item) => {
        html += `
            <div class="summary-row">
                <div>
                    ${platformIconInline(item.platform, 18)} <strong>${item.platform}</strong>
                    ${platformHasSubtypes(item.platform) ? `<span style="color: var(--text-secondary);">(${item.deviceType})</span>` : ""}
                    <br><small style="color: var(--text-secondary);">
                        ${item.quantity} perfil(es) × ${item.durationMonths} mes${item.durationMonths > 1 ? "es" : ""} × $${item.pricePerProfile.toFixed(2)}
                    </small>
                    <br><small style="color: var(--accent-primary);">
                        📅 ${formatDate(item.startDate)} → ${formatDate(item.endDate)} (${item.durationDays} días)
                    </small>
                    ${item.discount > 0 ? `<span class="discount-badge">${item.discountType} • -$${item.discount.toFixed(2)}</span>` : ""}
                </div>
                <div style="font-weight: 700; font-family: var(--font-mono); color: ${item.discount > 0 ? "var(--success)" : "var(--text-primary)"};">
                    $${item.total.toFixed(2)}
                </div>
            </div>
        `;
    });

    result.discountBreakdown.forEach((entry) => {
        const bg = entry.source === "custom_promo"
            ? "rgba(16, 185, 129, 0.12)"
            : entry.source === "base_time"
                ? "rgba(245, 158, 11, 0.12)"
                : "rgba(59, 130, 246, 0.12)";
        const icon = entry.source === "custom_promo" ? "🏷️" : entry.source === "base_time" ? "⏰" : "🎉";
        html += `
            <div class="summary-row" style="background: ${bg}; padding: 10px 12px; border-radius: 8px; margin: 8px 0;">
                <div>
                    <strong style="color: ${entry.color};">${icon} ${entry.label}</strong>
                    <br><small style="color: var(--text-secondary);">Aplica en: ${entry.platforms.join(", ")}</small>
                </div>
                <div style="font-weight: 700; font-family: var(--font-mono); color: ${entry.color}; font-size: 16px;">
                    -$${entry.amount.toFixed(2)}
                </div>
            </div>
        `;
    });

    html += `
        <div class="summary-row" style="margin-top: 8px;">
            <span>${totalLabel}</span>
            <span style="color: #fb7185; font-family: var(--font-mono); font-size: 22px;">$${result.grandTotal.toFixed(2)}</span>
        </div>
    `;

    return { html, result };
}

function updatePriceSummary() {
    const summary = document.getElementById("priceSummary");
    const content = document.getElementById("summaryContent");
    if (!summary || !content) return;

    if (currentCart.length === 0) {
        summary.style.display = "none";
        return;
    }

    summary.style.display = "block";
    const { html } = buildCartSummaryHtml(currentCart, "TOTAL A PAGAR", null, true, addClientSelectedPromos);
    content.innerHTML = html;
}

document.getElementById("clientForm").addEventListener("submit", function (e) {
    e.preventDefault();
    if (currentCart.length === 0) {
        alert("⚠️ Agrega al menos una plataforma al carrito");
        return;
    }

    const pricing = evaluatePricing(currentCart, null, true, addClientSelectedPromos);

    const firstName = document.getElementById("clientFirstName").value.trim();
    const lastName = document.getElementById("clientLastName").value.trim();
    const fullName = `${firstName} ${lastName}`;
    const customPin = document.getElementById("customPin").value.trim();
    const pin = generateUniquePIN(customPin || null);
    const paymentDate = document.getElementById("clientPaymentDate").value;
    const startDate = paymentDate ? parseLocalDate(paymentDate) : new Date();

    const assignments = [];

    for (const item of pricing.items) {
        const accounts = appData.accounts.filter((a) => item.accountIds.includes(a.id));
        const endDate = new Date(item.endDate);
        let assignedCount = 0;

        for (const acc of accounts) {
            if (assignedCount >= item.quantity) break;
            for (let i = acc.profiles.length - 1; i >= 0; i--) {
                if (isProfileSellable(acc.profiles[i]) && assignedCount < item.quantity) {
                    acc.profiles[i].occupied = true;
                    acc.profiles[i].clientId = pin;
                    acc.profiles[i].expiryDate = endDate.toISOString();

                    assignments.push({
                        platform: item.platform,
                        deviceType: item.deviceType,
                        accountEmail: acc.email,
                        password: acc.password,
                        profileNumber: acc.profiles[i].number,
                        durationMonths: item.durationMonths,
                        durationDays: item.durationDays,
                        expiryDate: endDate.toISOString(),
                        startDate: startDate.toISOString(),
                    });
                    assignedCount++;
                }
            }
        }
    }

    const totalPaid = pricing.grandTotal;
    const client = {
        pin,
        name: fullName,
        firstName,
        lastName,
        startDate: startDate.toISOString(),
        paymentDate,
        totalPaid,
        assignments,
        active: true,
        platformHistory: [],
        usedPromos: [],
        hasCompletedFirstPurchase: true,
    };

    recordClientPlatformHistory(client, assignments.map((a) => a.platform), pricing.appliedPromos);

    appData.clients.push(client);
    saveData().then(() => {
        showRegistrationResult(pin, assignments, totalPaid, fullName, pricing.totalDiscount);
        currentCart = [];
        updateAllViews();
    });
});

function showRegistrationResult(pin, assignments, total, fullName, totalDiscount) {
    document.getElementById("clientForm").style.display = "none";
    document.getElementById("registrationResult").style.display = "block";
    document.getElementById("generatedPin").textContent = pin;

    const container = document.getElementById("assignedProfiles");

    container.innerHTML = `
        <div style="text-align: center; margin-bottom: 18px;">
            <h4 style="color: var(--text-primary); margin-bottom: 4px; font-size: 18px;">${fullName}</h4>
            <p style="color: var(--text-secondary); font-size: 13.5px;">Cliente registrado exitosamente</p>
        </div>
        <div class="summary-box" style="margin-bottom: 18px;">
            <div class="summary-row" style="border: none; margin: 0; padding: 0;">
                <span>Total Pagado:</span>
                <span style="color: #fb7185; font-family: var(--font-mono); font-size: 20px; font-weight: 800;">$${total.toFixed(2)}</span>
            </div>
            ${totalDiscount > 0 ? `
            <div style="margin-top: 8px; padding: 8px 10px; background: rgba(16, 185, 129, 0.12); border-radius: 6px; font-size: 12px; color: var(--success);">
                🎉 Descuento aplicado: -$${totalDiscount.toFixed(2)}
            </div>
            ` : ""}
        </div>
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px;">
            <h4 style="color: var(--accent-primary); margin: 0;">📋 Perfiles Asignados</h4>
            <button type="button" class="btn-copy-sm" onclick="copyAllClientCredentials('${pin}')">📋 Copiar Todo</button>
        </div>
    `;

    assignments.forEach((ass, idx) => {
        const div = document.createElement("div");
        div.className = "client-result";
        div.innerHTML = `
            <div style="display: flex; justify-content: space-between; align-items: start; gap: 10px;">
                <div>
                    <strong style="font-size: 16px;">${platformIconInline(ass.platform, 20)} ${ass.platform}</strong>
                    ${platformHasSubtypes(ass.platform) ? `<span class="platform-subtype" style="margin-left: 6px;">${ass.deviceType}</span>` : ""}
                    <div style="font-size: 12px; color: var(--text-secondary); margin-top: 4px;">Perfil #${ass.profileNumber} • ${ass.durationMonths} mes${ass.durationMonths > 1 ? "es" : ""}</div>
                </div>
                <button type="button" class="btn-copy-sm" onclick="copyAssignmentCredentials('${pin}', ${idx})">📋 Copiar</button>
            </div>
            <div style="margin-top: 10px; padding-top: 10px; border-top: 1px solid var(--border-subtle); font-size: 13px;">
                <div style="margin-bottom: 4px; font-family: var(--font-mono);">📧 ${ass.accountEmail}</div>
                <div style="margin-bottom: 4px; font-family: var(--font-mono);">🔑 ${ass.password}</div>
                <div style="color: var(--warning); margin-top: 8px; font-weight: 600;">
                    ⏰ Vence: <span class="date-display">${formatDate(ass.expiryDate)}</span> (${ass.durationDays} días)
                </div>
            </div>
        `;
        container.appendChild(div);
    });
}

// =========================================================
// Tarjetas de Credenciales & Copia Directa
// =========================================================

function buildCredentialCardsHtml(client) {
    if (!isClientActive(client)) {
        return `<div class="info-box info-box-muted" style="margin: 0;">🚫 Este cliente está dado de baja y no tiene plataformas activas.</div>`;
    }

    const sortedWithIndex = client.assignments
        .map((ass, origIdx) => ({ ass, origIdx }))
        .sort((a, b) => getDaysRemaining(b.ass.expiryDate) - getDaysRemaining(a.ass.expiryDate));

    return sortedWithIndex.map(({ ass, origIdx }) => {
        const assDaysLeft = getDaysRemaining(ass.expiryDate);
        const isExpired = assDaysLeft <= 0;

        return `
            <div class="cred-card${isExpired ? " cred-expired" : ""}">
                <div class="cred-card-header">
                    <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
                        <span style="font-size: 20px;">${platformIconInline(ass.platform, 20)}</span>
                        <strong style="font-size: 14.5px; color: ${isExpired ? "#fda4af" : "var(--text-primary)"};">${ass.platform}</strong>
                        ${platformHasSubtypes(ass.platform) ? `<span class="platform-subtype">${ass.deviceType}</span>` : ""}
                    </div>
                    <span class="badge ${assDaysLeft <= 3 ? "badge-danger" : assDaysLeft <= 10 ? "badge-warning" : "badge-success"}">
                        ${formatDaysBadge(assDaysLeft)}
                    </span>
                </div>
                <div class="cred-card-body">
                    <div style="display: flex; justify-content: space-between; margin-bottom: 6px; font-size: 12px; color: var(--text-muted);">
                        <span>👤 Perfil #${ass.profileNumber}</span>
                        <span>${ass.durationMonths || 1} mes${(ass.durationMonths || 1) > 1 ? "es" : ""}</span>
                    </div>
                    <div class="cred-line"><span>📧</span><span style="color: #93c5fd;">${ass.accountEmail}</span></div>
                    <div class="cred-line" style="margin-bottom: 0;"><span>🔑</span><span style="color: #fcd34d;">${ass.password}</span></div>
                </div>
                <div class="cred-card-footer">
                    <span style="color: var(--text-secondary);">⏰ <span class="date-display" style="color: #fcd34d;">${formatDate(ass.expiryDate)}</span></span>
                    <button type="button" class="btn-copy-sm" onclick="event.stopPropagation(); copyAssignmentCredentials('${client.pin}', ${origIdx})">
                        📋 Copiar
                    </button>
                </div>
            </div>
        `;
    }).join("");
}

function formatAssignmentCredentials(ass) {
    const platformLabel = platformHasSubtypes(ass.platform) ? `${ass.platform} (${ass.deviceType})` : ass.platform;
    return `${platformLabel}\nCorreo: ${ass.accountEmail}\nContraseña: ${ass.password}`;
}

function copyToClipboard(text, successMessage) {
    const done = () => showNotification(successMessage || "✅ Copiado al portapapeles", "success");
    const fallback = () => {
        try {
            const textarea = document.createElement("textarea");
            textarea.value = text;
            textarea.style.position = "fixed";
            textarea.style.opacity = "0";
            document.body.appendChild(textarea);
            textarea.focus();
            textarea.select();
            document.execCommand("copy");
            document.body.removeChild(textarea);
            done();
        } catch {
            alert("⚠️ No se pudo copiar automáticamente. Copiá el texto a mano.");
        }
    };

    if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done).catch(fallback);
    } else {
        fallback();
    }
}

function copyAssignmentCredentials(pin, assignmentIndex) {
    const client = appData.clients.find((c) => c.pin === pin);
    if (!client || !client.assignments) return;
    const ass = client.assignments[assignmentIndex];
    if (!ass) return;
    copyToClipboard(formatAssignmentCredentials(ass), `✅ Copiado: ${ass.platform} (${client.name})`);
}

function copyAllClientCredentials(pin) {
    const client = appData.clients.find((c) => c.pin === pin);
    if (!isClientActive(client)) {
        alert("⚠️ Este cliente no tiene plataformas contratadas.");
        return;
    }

    const sortedAssignments = [...client.assignments].sort((a, b) => getDaysRemaining(b.expiryDate) - getDaysRemaining(a.expiryDate));
    const text = sortedAssignments.map(formatAssignmentCredentials).join("\n\n");
    copyToClipboard(text, `✅ Copiadas ${sortedAssignments.length} plataforma${sortedAssignments.length > 1 ? "s" : ""} de ${client.name}`);
}

// =========================================================
// Ordenamiento, Filtros, Clientes Activos y Dados de Baja
// =========================================================

function getClientSortPlatform(client) {
    if (!isClientActive(client)) return "";
    return [...client.assignments.map((a) => a.platform)].sort((a, b) => a.localeCompare(b))[0];
}

function getClientNames(client) {
    const fallbackLast = client.name ? client.name.split(" ").pop() : "";
    const lastName = (client.lastName || fallbackLast || "").toLowerCase();
    const firstName = (client.firstName || (client.name ? client.name.replace(" " + fallbackLast, "") : "") || "").toLowerCase();
    return { lastName, firstName };
}

function compareClients(a, b) {
    const namesA = getClientNames(a);
    const namesB = getClientNames(b);
    const lastNameTiebreak = namesA.lastName.localeCompare(namesB.lastName) || namesA.firstName.localeCompare(namesB.firstName);

    let cmp;
    switch (currentSortField) {
        case "platform":
            cmp = getClientSortPlatform(a).toLowerCase().localeCompare(getClientSortPlatform(b).toLowerCase());
            break;
        case "expiry": {
            const dA = getClientDaysLeft(a);
            const dB = getClientDaysLeft(b);
            const nA = dA === null ? Number.MAX_SAFE_INTEGER : dA;
            const nB = dB === null ? Number.MAX_SAFE_INTEGER : dB;
            cmp = nA - nB;
            break;
        }
        case "estado":
            cmp = getClientSeverity(a) - getClientSeverity(b);
            break;
        case "lastName":
        default:
            cmp = namesA.lastName.localeCompare(namesB.lastName);
    }

    if (currentSortDirection === "desc") cmp = -cmp;
    return cmp !== 0 ? cmp : lastNameTiebreak;
}

function handleSortButtonClick(field) {
    if (currentSortField !== field) {
        currentSortField = field;
        currentSortDirection = "desc";
    } else if (currentSortDirection === "desc") {
        currentSortDirection = "asc";
    } else {
        currentSortField = "lastName";
        currentSortDirection = "desc";
    }

    renderClients();
    const searchInput = document.getElementById("clientSearch");
    if (searchInput && searchInput.value.trim().length >= 2) {
        searchClients();
    }
}

function updateSortButtonsUI() {
    ["lastName", "platform", "expiry", "estado"].forEach((field) => {
        const btn = document.getElementById("sortBtn-" + field);
        if (!btn) return;
        if (field === currentSortField) {
            btn.textContent = currentSortDirection === "desc" ? "▼" : "▲";
            btn.classList.add("sort-btn-active");
        } else {
            btn.textContent = "⇅";
            btn.classList.remove("sort-btn-active");
        }
    });
}

function getPlatformFilterKey(platform, deviceType) {
    return platformHasSubtypes(platform) ? `${platform}::${deviceType || ""}` : platform;
}

function clientMatchesPlatformFilters(client) {
    if (activePlatformFilters.size === 0) return true;
    return (client.assignments || []).some((a) => activePlatformFilters.has(getPlatformFilterKey(a.platform, a.deviceType)));
}

function renderPlatformFilterButtons() {
    const container = document.getElementById("platformFilterButtons");
    if (!container) return;

    const seen = new Map();
    appData.accounts.forEach((acc) => {
        const key = getPlatformFilterKey(acc.platform, acc.deviceType);
        if (!seen.has(key)) {
            const label = platformHasSubtypes(acc.platform) ? `${acc.platform} ${acc.deviceType}` : acc.platform;
            seen.set(key, { key, label, platform: acc.platform });
        }
    });

    const entries = [...seen.values()].sort((a, b) => a.label.localeCompare(b.label));

    if (entries.length === 0) {
        container.innerHTML = '<small style="color: var(--text-muted);">Todavía no hay cuentas registradas.</small>';
        return;
    }

    container.innerHTML = entries.map((entry) => {
        const isActive = activePlatformFilters.has(entry.key);
        const safeKey = escapeAttr(entry.key);
        return `<button type="button" class="platform-filter-btn${isActive ? " active" : ""}" onclick="togglePlatformFilter('${safeKey}')">${platformIconInline(entry.platform, 15)} ${entry.label}</button>`;
    }).join("");
}

function togglePlatformFilter(key) {
    if (activePlatformFilters.has(key)) {
        activePlatformFilters.delete(key);
    } else {
        activePlatformFilters.add(key);
    }
    renderPlatformFilterButtons();
    renderClients();
    const searchInput = document.getElementById("clientSearch");
    if (searchInput && searchInput.value.trim().length >= 2) {
        searchClients();
    }
}

function toggleClientExpand(pin) {
    if (expandedClientPins.has(pin)) {
        expandedClientPins.delete(pin);
    } else {
        expandedClientPins.add(pin);
    }
    renderClients();
}

function updateNavBadges() {
    const activeClients = appData.clients.filter(isClientActive);
    const inactiveClients = appData.clients.filter((c) => !isClientActive(c));
    const activePromosCount = (appData.promos || []).filter((p) => p.active).length;

    const alertsCount = activeClients.filter((c) => {
        const days = getClientDaysLeft(c);
        return days !== null && days <= 10;
    }).length;

    const activeBadge = document.getElementById("activeClientsBadge");
    if (activeBadge) activeBadge.textContent = activeClients.length;

    const inactiveBadge = document.getElementById("inactiveClientsBadge");
    if (inactiveBadge) {
        inactiveBadge.textContent = inactiveClients.length;
        inactiveBadge.style.display = inactiveClients.length > 0 ? "inline-block" : "none";
    }

    const alertsBadge = document.getElementById("alertsNavBadge");
    if (alertsBadge) {
        alertsBadge.textContent = alertsCount;
        alertsBadge.style.display = alertsCount > 0 ? "inline-block" : "none";
    }

    const promosBadge = document.getElementById("activePromosBadge");
    if (promosBadge) {
        promosBadge.textContent = activePromosCount;
        promosBadge.style.display = activePromosCount > 0 ? "inline-block" : "none";
    }

    const goToInactiveBanner = document.getElementById("goToInactiveBanner");
    const goToInactiveCount = document.getElementById("goToInactiveCount");
    if (goToInactiveBanner && goToInactiveCount) {
        goToInactiveCount.textContent = inactiveClients.length;
        goToInactiveBanner.style.display = inactiveClients.length > 0 ? "inline-flex" : "none";
    }
}

function renderClients() {
    const tbody = document.getElementById("clientsTable");
    if (!tbody) return;
    tbody.innerHTML = "";

    const sortedClients = appData.clients
        .filter((c) => isClientActive(c) && clientMatchesPlatformFilters(c))
        .sort((a, b) => compareClients(a, b));

    updateSortButtonsUI();
    updateNavBadges();

    if (sortedClients.length === 0) {
        tbody.innerHTML = `
            <tr>
                <td colspan="6" class="empty-state">
                    <div class="empty-state-icon">👥</div>
                    <p>${activePlatformFilters.size > 0 ? "Ningún cliente activo tiene las plataformas seleccionadas" : "No hay clientes activos registrados"}</p>
                </td>
            </tr>
        `;
        return;
    }

    sortedClients.forEach((client) => {
        const daysLeft = getClientDaysLeft(client);
        const status = getStatusByDays(daysLeft);
        const platforms = [...new Set(client.assignments.map((a) => a.platform))];
        const lastName = client.lastName || client.name.split(" ").pop();
        const firstName = client.firstName || client.name.replace(" " + lastName, "");
        const nearestExpiry = client.assignments.reduce((nearest, a) =>
            parseLocalDate(a.expiryDate) < parseLocalDate(nearest.expiryDate) ? a : nearest
        ).expiryDate;
        const isExpanded = expandedClientPins.has(client.pin);

        const tr = document.createElement("tr");
        tr.className = "client-row-clickable" + (isExpanded ? " client-row-expanded" : "");
        tr.onclick = () => toggleClientExpand(client.pin);
        tr.innerHTML = `
            <td><span class="pin-pill">${client.pin}</span></td>
            <td><span class="expand-chevron">▸</span><strong>${lastName}</strong>, ${firstName}</td>
            <td>${platforms.map((p) => `<span title="${p}" style="margin-right: 4px;">${platformIconInline(p, 18)}</span>`).join("")} <small style="color: var(--text-muted);">(${platforms.length})</small></td>
            <td>
                <span class="date-display">${formatDate(nearestExpiry)}</span><br>
                <small style="color: ${daysLeft <= 3 ? "var(--accent-danger)" : daysLeft <= 10 ? "var(--warning)" : "var(--success)"}; font-weight: 600;">${formatDaysShort(daysLeft)}</small>
            </td>
            <td><span class="badge ${status.class}">${status.text}</span></td>
            <td>
                <div class="action-btns">
                    <button type="button" class="btn btn-primary btn-icon" onclick="event.stopPropagation(); copyAllClientCredentials('${client.pin}')" title="Copiar todas las credenciales">📋</button>
                    <button type="button" class="btn btn-secondary btn-icon" onclick="event.stopPropagation(); editClient('${client.pin}')" title="Editar">✏️</button>
                    <button type="button" class="btn btn-warning btn-icon" onclick="event.stopPropagation(); renewClient('${client.pin}')" title="Renovar">🔄</button>
                </div>
            </td>
        `;
        tbody.appendChild(tr);

        if (isExpanded) {
            const expTr = document.createElement("tr");
            expTr.className = "client-expanded-row";
            expTr.innerHTML = `
                <td colspan="6">
                    <div class="client-drawer">
                        <div class="client-drawer-header">
                            <div class="client-drawer-meta">
                                <span>💰 Total Pagado: <strong style="color: #34d399; font-family: var(--font-mono);">$${(client.totalPaid || 0).toFixed(2)}</strong></span>
                                <span>📅 Último Pago: <strong class="date-display">${formatDate(client.paymentDate)}</strong></span>
                                <span>📺 <strong>${client.assignments.length}</strong> perfil${client.assignments.length === 1 ? "" : "es"}</span>
                            </div>
                            <button type="button" class="btn btn-primary" style="padding: 7px 14px; font-size: 12px;" onclick="copyAllClientCredentials('${client.pin}')">
                                📋 Copiar Todas las Credenciales
                            </button>
                        </div>
                        <div class="client-drawer-grid">
                            ${buildCredentialCardsHtml(client)}
                        </div>
                    </div>
                </td>
            `;
            tbody.appendChild(expTr);
        }
    });
}

function renderInactiveClients() {
    const tbody = document.getElementById("inactiveClientsTable");
    const headerSub = document.getElementById("inactiveClientsCountHeader");
    if (!tbody) return;

    const searchInput = document.getElementById("inactiveClientSearch");
    const query = searchInput ? searchInput.value.toLowerCase().trim() : "";

    const inactive = appData.clients
        .filter((c) => !isClientActive(c))
        .filter((c) => {
            if (!query) return true;
            return (
                (c.name && c.name.toLowerCase().includes(query)) ||
                (c.firstName && c.firstName.toLowerCase().includes(query)) ||
                (c.lastName && c.lastName.toLowerCase().includes(query)) ||
                (c.pin && c.pin.includes(query))
            );
        })
        .sort((a, b) => {
            const dA = a.deactivatedAt ? new Date(a.deactivatedAt).getTime() : 0;
            const dB = b.deactivatedAt ? new Date(b.deactivatedAt).getTime() : 0;
            if (dB !== dA) return dB - dA;
            return getClientNames(a).lastName.localeCompare(getClientNames(b).lastName);
        });

    const totalInactive = appData.clients.filter((c) => !isClientActive(c)).length;
    if (headerSub) {
        headerSub.textContent = totalInactive === 0
            ? "No hay clientes dados de baja actualmente."
            : `${totalInactive} cliente${totalInactive === 1 ? "" : "s"} sin plataformas activas.`;
    }

    tbody.innerHTML = "";
    updateNavBadges();

    if (inactive.length === 0) {
        tbody.innerHTML = `
            <tr>
                <td colspan="6" class="empty-state">
                    <div class="empty-state-icon">✅</div>
                    <p>${query ? "Ningún cliente dado de baja coincide con tu búsqueda" : "No hay clientes dados de baja"}</p>
                </td>
            </tr>
        `;
        return;
    }

    inactive.forEach((client) => {
        const lastName = client.lastName || client.name.split(" ").pop();
        const firstName = client.firstName || client.name.replace(" " + lastName, "");

        const tr = document.createElement("tr");
        tr.innerHTML = `
            <td><span class="pin-pill pin-pill-muted">${client.pin}</span></td>
            <td><strong>${lastName}</strong>, ${firstName}</td>
            <td><span class="date-display">${formatDate(client.paymentDate)}</span></td>
            <td><span class="date-display" style="color: var(--text-secondary);">${client.deactivatedAt ? formatDate(client.deactivatedAt) : "—"}</span></td>
            <td><span class="badge badge-muted">🚫 Dado de baja</span></td>
            <td>
                <div class="action-btns">
                    <button type="button" class="btn btn-success" onclick="renewClient('${client.pin}')" style="padding: 7px 12px; font-size: 12px;" title="Asignar plataformas y reactivar">🔄 Reactivar</button>
                    <button type="button" class="btn btn-secondary btn-icon" onclick="editClient('${client.pin}')" title="Editar">✏️</button>
                    <button type="button" class="btn btn-danger btn-icon" onclick="deleteClientByPin('${client.pin}')" title="Eliminar definitivamente">🗑️</button>
                </div>
            </td>
        `;
        tbody.appendChild(tr);
    });
}

function searchClients() {
    const query = document.getElementById("clientSearch").value.toLowerCase().trim();
    const resultsDiv = document.getElementById("searchResults");
    const listDiv = document.getElementById("searchResultsList");
    if (!resultsDiv || !listDiv) return;

    if (query.length < 2) {
        resultsDiv.style.display = "none";
        return;
    }

    const matches = appData.clients.filter(
        (c) =>
            clientMatchesPlatformFilters(c) &&
            (c.name.toLowerCase().includes(query) ||
                (c.firstName && c.firstName.toLowerCase().includes(query)) ||
                (c.lastName && c.lastName.toLowerCase().includes(query)) ||
                c.pin.includes(query) ||
                (c.assignments || []).some((a) => a.platform.toLowerCase().includes(query))),
    );

    matches.sort((a, b) => compareClients(a, b));

    if (matches.length === 0) {
        listDiv.innerHTML = '<p style="color: var(--text-secondary); padding: 10px 0;">No se encontraron clientes</p>';
    } else {
        listDiv.innerHTML = "";
        matches.forEach((client) => {
            const active = isClientActive(client);
            const daysLeft = getClientDaysLeft(client);
            const status = getStatusByDays(daysLeft);
            const lastName = client.lastName || client.name.split(" ").pop();
            const firstName = client.firstName || client.name.replace(" " + lastName, "");

            const div = document.createElement("div");
            div.className = "client-result";
            div.style.marginBottom = "18px";

            const badgeLabel = !active
                ? "🚫 Dado de baja"
                : daysLeft < 0 ? `Vencido • ${formatDaysShort(daysLeft)}` : daysLeft === 0 ? "Vence hoy" : `${status.text} • ${formatDaysShort(daysLeft)}`;

            let html = `
                <div style="display: flex; justify-content: space-between; align-items: start; gap: 12px; flex-wrap: wrap; margin-bottom: 14px; padding-bottom: 14px; border-bottom: 1px solid var(--border-subtle);">
                    <div>
                        <strong style="font-size: 19px; color: var(--text-primary);">${lastName}, ${firstName}</strong>
                        <div style="margin-top: 8px; display: flex; align-items: center; gap: 10px; flex-wrap: wrap;">
                            <span class="pin-pill ${active ? "" : "pin-pill-muted"}" style="font-size: 15px; padding: 4px 11px;">PIN: ${client.pin}</span>
                            <span style="font-size: 13px; color: var(--text-secondary);">💰 <strong style="color: #34d399; font-family: var(--font-mono);">$${(client.totalPaid || 0).toFixed(2)}</strong></span>
                            <span style="font-size: 13px; color: var(--text-secondary);">📅 <span class="date-display">${formatDate(client.paymentDate)}</span></span>
                        </div>
                    </div>
                    <span class="badge ${status.class}" style="font-size: 13px; padding: 7px 14px;">${badgeLabel}</span>
                </div>
            `;

            if (!active) {
                html += `
                    <div class="info-box info-box-muted" style="margin-bottom: 14px;">
                        🚫 Este cliente está <strong>dado de baja</strong> y no tiene plataformas contratadas actualmente. Podés reactivarlo asignándole nuevas plataformas.
                    </div>
                `;
            } else {
                html += `
                    <div style="display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; margin: 14px 0 12px;">
                        <h4 style="color: var(--accent-primary); font-size: 15px; margin: 0;">
                            📺 Plataformas Contratadas (${client.assignments.length})
                        </h4>
                        <button type="button" class="btn btn-primary" onclick="copyAllClientCredentials('${client.pin}')" style="padding: 7px 14px; font-size: 12px;">
                            📋 Copiar Todas las Credenciales
                        </button>
                    </div>
                    <div class="client-drawer-grid">
                        ${buildCredentialCardsHtml(client)}
                    </div>
                `;
            }

            html += `
                <div style="display: flex; gap: 8px; flex-wrap: wrap; margin-top: 16px; padding-top: 14px; border-top: 1px solid var(--border-subtle);">
                    <button type="button" class="btn btn-secondary" onclick="editClient('${client.pin}')" style="flex: 1;">✏️ Editar</button>
                    <button type="button" class="btn ${active ? "btn-warning" : "btn-success"}" onclick="renewClient('${client.pin}')" style="flex: 1;">${active ? "🔄 Renovar" : "🔄 Reactivar"}</button>
                    <button type="button" class="btn btn-danger" onclick="deleteClientByPin('${client.pin}')" style="flex: 1;">🗑️ Eliminar</button>
                </div>
            `;

            div.innerHTML = html;
            listDiv.appendChild(div);
        });
    }
    resultsDiv.style.display = "block";
}

function deleteClientByPin(pin) {
    const client = appData.clients.find((c) => c.pin === pin);
    if (!client) return;

    if (!confirm(`⚠️ ¿Eliminar permanentemente a ${client.name}?\n\nSe liberarán todos sus perfiles (si tuviera).`)) {
        return;
    }

    appData.accounts.forEach((acc) => {
        acc.profiles.forEach((p) => {
            if (p.clientId === pin) {
                p.occupied = false;
                p.clientId = null;
                p.expiryDate = null;
            }
        });
    });

    expandedClientPins.delete(pin);
    appData.clients = appData.clients.filter((c) => c.pin !== pin);
    saveData().then(() => {
        updateAllViews();
        const searchInput = document.getElementById("clientSearch");
        if (searchInput && searchInput.value.trim().length >= 2) searchClients();
        showNotification(`✅ Cliente ${client.name} eliminado correctamente`, "success");
    });
}

function deleteClientFromSearch(pin) {
    deleteClientByPin(pin);
}

// =========================================================
// Editar Cliente
// =========================================================

function editClient(pin) {
    const client = appData.clients.find((c) => c.pin === pin);
    if (!client) return;

    editingClientPin = pin;
    editingClientOriginalPaymentDate = client.paymentDate ? client.paymentDate.split("T")[0] : "";

    document.getElementById("editClientOldPin").value = pin;
    document.getElementById("editClientFirstName").value = client.firstName || client.name.split(" ")[0] || "";
    document.getElementById("editClientLastName").value = client.lastName || client.name.split(" ").slice(1).join(" ") || "";
    document.getElementById("editClientPin").value = client.pin;
    document.getElementById("editClientPaymentDate").value = editingClientOriginalPaymentDate;

    const newPlatformsStartInput = document.getElementById("editNewPlatformsStartDate");
    if (newPlatformsStartInput) newPlatformsStartInput.value = toLocalDateInputValue(new Date());

    // Historial de plataformas ya contratadas (para control de Promo Bienvenida)
    const historyBox = document.getElementById("editClientHistoryBox");
    const history = getClientPlatformHistory(client);
    if (historyBox) {
        if (history.length > 0) {
            historyBox.style.display = "block";
            historyBox.innerHTML = `📜 <strong>Historial contratado:</strong> ${history.join(", ")} <span style="color: var(--text-muted);">(no califican a promos de 1ra vez por app)</span>`;
        } else {
            historyBox.style.display = "none";
        }
    }

    initSelectedPromosForContext(editClientSelectedPromos, client, false);
    renderPromoToggleStrip("editClientPromosBar", client, false, editClientSelectedPromos, "toggleEditClientPromo");

    renderEditCurrentAssignments(client);
    editCurrentCart = [];
    updateEditPlatformSelection();
    document.getElementById("editPriceSummary").style.display = "none";
    document.getElementById("editClientForm").style.display = "block";
    document.getElementById("editRegistrationResult").style.display = "none";

    openModal("editClientModal");
}

function updateEditDatePreviews() {
    updateEditPriceSummary();
}

function onEditNewStartDateChange() {
    const startDateInput = document.getElementById("editNewPlatformsStartDate");
    if (startDateInput && startDateInput.value && editCurrentCart.length > 0) {
        const startDate = parseLocalDate(startDateInput.value);
        editCurrentCart.forEach((item) => {
            const endDate = calculateExpiryDate(startDate, item.durationMonths);
            item.startDate = startDate.toISOString();
            item.endDate = endDate.toISOString();
            item.durationDays = getExactDaysBetween(startDate, endDate);
        });
    }
    updateEditPriceSummary();
}

function unifyExpiryDates() {
    const client = appData.clients.find((c) => c.pin === editingClientPin);
    if (!client || !client.assignments || client.assignments.length < 2) return;

    const dates = client.assignments.map((a) => parseLocalDate(a.expiryDate).getTime());
    const minDate = Math.min(...dates);
    const maxDate = Math.max(...dates);

    if (minDate === maxDate) {
        showNotification("✅ Todas las suscripciones ya tienen la misma fecha de vencimiento.", "info");
        return;
    }

    const midTimestamp = Math.round((minDate + maxDate) / 2);
    const midDate = new Date(midTimestamp);
    midDate.setHours(0, 0, 0, 0);

    const formatted = midDate.toLocaleDateString("es-AR", { day: "2-digit", month: "long", year: "numeric" });

    if (!confirm(`📅 Fecha sugerida para unificar: ${formatted}\n\nTodas las suscripciones de ${client.name} pasarán a vencer en esa fecha.\n\n¿Confirmar?`)) return;

    const newIso = midDate.toISOString();

    client.assignments.forEach((ass) => {
        ass.expiryDate = newIso;
        const found = findAssignedProfile(client, ass);
        if (found) found.profile.expiryDate = newIso;
    });

    saveData().then(() => {
        renderEditCurrentAssignments(client);
        updateAllViews();
        showNotification(`✅ Fechas unificadas al ${formatted}`, "success");
    });
}

function renderEditCurrentAssignments(client) {
    const container = document.getElementById("editCurrentAssignments");
    if (!client.assignments || client.assignments.length === 0) {
        container.innerHTML = '<div class="info-box info-box-muted">🚫 Este cliente está dado de baja (no tiene plataformas contratadas). Podés agregarle nuevas plataformas abajo para reactivarlo.</div>';
        return;
    }

    const dates = client.assignments.map((a) => parseLocalDate(a.expiryDate).getTime());
    const allSameDate = dates.every((d) => d === dates[0]);

    container.innerHTML = "";

    if (!allSameDate && client.assignments.length >= 2) {
        const midD = new Date(Math.round((Math.min(...dates) + Math.max(...dates)) / 2));
        midD.setHours(0, 0, 0, 0);
        const midFormatted = midD.toLocaleDateString("es-AR", { day: "2-digit", month: "long", year: "numeric" });
        const banner = document.createElement("div");
        banner.style.cssText = "background: rgba(59,130,246,0.1); border: 1px solid rgba(59,130,246,0.4); border-radius: 12px; padding: 13px 16px; margin-bottom: 14px; display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap;";
        banner.innerHTML = `
            <div style="font-size: 13px; color: var(--text-secondary);">
                <strong style="color: #60a5fa;">📅 Fechas distintas detectadas</strong><br>
                Punto medio sugerido: <strong style="color: var(--text-primary);">${midFormatted}</strong>
            </div>
            <button type="button" class="btn btn-primary" onclick="unifyExpiryDates()" style="white-space: nowrap; padding: 8px 14px; font-size: 12px;">
                Unificar fechas
            </button>
        `;
        container.appendChild(banner);
    }

    client.assignments.forEach((ass, idx) => {
        const daysLeft = getDaysRemaining(ass.expiryDate);
        const isExpired = daysLeft <= 0;

        const div = document.createElement("div");
        div.className = "client-result";
        div.style.cssText = `border-color: ${isExpired ? "rgba(244, 63, 94, 0.55)" : "rgba(59, 130, 246, 0.35)"}; margin-bottom: 10px;`;
        div.innerHTML = `
            <div style="display: flex; justify-content: space-between; align-items: center; gap: 10px;">
                <div>
                    <strong style="font-size: 15.5px; color: ${isExpired ? "#fda4af" : "var(--text-primary)"};">
                        ${platformIconInline(ass.platform, 18)} ${ass.platform}
                    </strong>
                    ${platformHasSubtypes(ass.platform) ? `<span class="platform-subtype" style="margin-left: 6px;">${ass.deviceType}</span>` : ""}
                    <div style="font-size: 12px; color: var(--text-secondary); margin-top: 4px;">
                        Perfil #${ass.profileNumber} • ${ass.durationMonths || 1} mes${(ass.durationMonths || 1) > 1 ? "es" : ""} • Vence: <span class="date-display">${formatDate(ass.expiryDate)}</span>
                    </div>
                </div>
                <div style="text-align: right; flex-shrink: 0;">
                    <span class="badge ${daysLeft <= 3 ? "badge-danger" : daysLeft <= 10 ? "badge-warning" : "badge-success"}">
                        ${formatDaysBadge(daysLeft)}
                    </span>
                </div>
            </div>
            <div style="display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--border-subtle);">
                <button type="button" onclick="renewEditAssignment(${idx})" class="btn btn-warning" style="padding: 7px 8px; font-size: 11.5px;">
                    🔄 Renovar
                </button>
                <button type="button" onclick="openChangeExpiryDate(${idx})" class="btn btn-primary" style="padding: 7px 8px; font-size: 11.5px;">
                    📅 Fecha
                </button>
                <button type="button" onclick="moveClientAccount(${idx})" class="btn btn-secondary" style="padding: 7px 8px; font-size: 11.5px;">
                    🔀 Mover
                </button>
                <button type="button" onclick="removeEditAssignment(${idx})" class="btn btn-danger" style="padding: 7px 8px; font-size: 11.5px;">
                    ❌ Quitar
                </button>
            </div>
        `;
        container.appendChild(div);
    });
}

function openChangeExpiryDate(assignmentIndex) {
    const client = appData.clients.find((c) => c.pin === editingClientPin);
    if (!client) return;
    const ass = client.assignments[assignmentIndex];
    if (!ass) return;

    changeExpiryAssignmentIndex = assignmentIndex;
    const config = getPlatformConfig(ass.platform);
    document.getElementById("changeExpiryPlatformLabel").textContent =
        `${config.icon} ${ass.platform}${platformHasSubtypes(ass.platform) ? " (" + ass.deviceType + ")" : ""} — Perfil #${ass.profileNumber}`;

    const dateInput = document.getElementById("changeExpiryDateInput");
    dateInput.value = toLocalDateInputValue(ass.expiryDate);

    document.getElementById("changeExpiryApplyAll").checked = false;

    openModal("changeExpiryModal");
}

function confirmChangeExpiryDate() {
    const client = appData.clients.find((c) => c.pin === editingClientPin);
    if (!client || changeExpiryAssignmentIndex === null) return;

    const dateValue = document.getElementById("changeExpiryDateInput").value;
    if (!dateValue) {
        alert("⚠️ Elegí una fecha.");
        return;
    }
    const applyAll = document.getElementById("changeExpiryApplyAll").checked;

    const newDate = parseLocalDate(dateValue);
    newDate.setHours(0, 0, 0, 0);
    const newIso = newDate.toISOString();

    const targets = applyAll ? client.assignments : [client.assignments[changeExpiryAssignmentIndex]];

    targets.forEach((ass) => {
        if (!ass) return;
        ass.expiryDate = newIso;
        const found = findAssignedProfile(client, ass);
        if (found) found.profile.expiryDate = newIso;
    });

    saveData().then(() => {
        closeModal("changeExpiryModal");
        changeExpiryAssignmentIndex = null;
        renderEditCurrentAssignments(client);
        updateAllViews();
        showNotification(`✅ Fecha actualizada al ${formatDate(newDate)}`, "success");
    });
}

function moveClientAccount(assignmentIndex) {
    const client = appData.clients.find((c) => c.pin === editingClientPin);
    if (!client) return;

    const ass = client.assignments[assignmentIndex];

    const candidates = appData.accounts.filter((a) => {
        if (a.email === ass.accountEmail && a.platform === ass.platform) return false;
        if (a.platform !== ass.platform) return false;
        if (platformHasSubtypes(ass.platform) && a.deviceType !== ass.deviceType) return false;
        return a.profiles.some(isProfileSellable);
    });

    if (candidates.length === 0) {
        alert("⚠️ No hay otras cuentas de " + ass.platform + " con cupos disponibles.");
        return;
    }

    let msg = "Selecciona la cuenta destino para mover a " + client.name + ":\n\n";
    candidates.forEach((acc, i) => {
        const free = acc.profiles.filter(isProfileSellable).length;
        msg += `${i + 1}. ${acc.email} (${free} cupos libres)\n`;
    });
    msg += "\nIngresá el número:";

    const choice = prompt(msg);
    if (!choice || isNaN(choice)) return;
    const choiceIdx = parseInt(choice, 10) - 1;
    if (choiceIdx < 0 || choiceIdx >= candidates.length) {
        alert("Opción inválida.");
        return;
    }

    const targetAccount = candidates[choiceIdx];
    const freeProfile = targetAccount.profiles.find(isProfileSellable);
    if (!freeProfile) {
        alert("⚠️ No se encontró un perfil libre en esa cuenta.");
        return;
    }

    const sourceFound = findAssignedProfile(client, ass);
    if (sourceFound) {
        sourceFound.profile.occupied = false;
        sourceFound.profile.clientId = null;
        sourceFound.profile.expiryDate = null;
    }

    freeProfile.occupied = true;
    freeProfile.clientId = client.pin;
    freeProfile.expiryDate = ass.expiryDate;

    ass.accountEmail = targetAccount.email;
    ass.password = targetAccount.password;
    ass.profileNumber = freeProfile.number;

    saveData().then(() => {
        renderEditCurrentAssignments(client);
        updateAllViews();
        showNotification(`✅ ${ass.platform} movido a ${targetAccount.email} (Perfil #${freeProfile.number})`, "success");
    });
}

function findAssignedProfile(client, assignment) {
    const matchesAccountByEmail = (a) => {
        if (platformHasSubtypes(assignment.platform)) {
            return a.email === assignment.accountEmail &&
                a.platform === assignment.platform &&
                a.deviceType === assignment.deviceType;
        }
        return a.email === assignment.accountEmail && a.platform === assignment.platform;
    };

    let account = appData.accounts.find(matchesAccountByEmail);
    let profile = account
        ? account.profiles.find((p) => p.number === assignment.profileNumber && p.clientId === client.pin)
        : null;

    if (account && profile) return { account, profile };

    const candidates = appData.accounts.filter((a) => {
        if (a.platform !== assignment.platform) return false;
        if (platformHasSubtypes(assignment.platform) && a.deviceType !== assignment.deviceType) return false;
        return a.profiles.some((p) => p.number === assignment.profileNumber && p.clientId === client.pin);
    });

    if (candidates.length === 0) return null;

    const foundAccount = candidates[0];
    const foundProfile = foundAccount.profiles.find(
        (p) => p.number === assignment.profileNumber && p.clientId === client.pin
    );

    if (foundAccount.email !== assignment.accountEmail) {
        assignment.accountEmail = foundAccount.email;
    }

    return { account: foundAccount, profile: foundProfile };
}

function removeEditAssignment(assignmentIndex) {
    const client = appData.clients.find((c) => c.pin === editingClientPin);
    if (!client) return;

    const assignment = client.assignments[assignmentIndex];
    if (!assignment) return;

    const willBecomeInactive = client.assignments.length === 1;
    const extraWarn = willBecomeInactive
        ? "\n\nComo es su última plataforma, el cliente pasará automáticamente a la sección '🚫 Dados de Baja'."
        : "";

    if (!confirm(`¿Quitar ${assignment.platform} (Perfil #${assignment.profileNumber}) de ${client.name}?\n\nEl perfil quedará libre para otros clientes.${extraWarn}`)) {
        return;
    }

    // Asegurar que la plataforma permanezca en el historial antes de quitarla
    recordClientPlatformHistory(client, [assignment.platform], []);

    const found = findAssignedProfile(client, assignment);
    if (found) {
        found.profile.occupied = false;
        found.profile.clientId = null;
        found.profile.expiryDate = null;
    } else {
        console.warn("Cuenta/perfil no encontrado para liberar:", assignment);
        alert("⚠️ No se encontró el perfil asociado en ninguna cuenta. Revisá '🔧 Verificar cuentas' en la sección Cuentas para liberarlo manualmente.");
    }

    client.assignments.splice(assignmentIndex, 1);

    if (client.assignments.length === 0) {
        client.active = false;
        client.totalPaid = 0;
        client.deactivatedAt = new Date().toISOString();
        expandedClientPins.delete(client.pin);
    }

    saveData().then(() => {
        renderEditCurrentAssignments(client);
        updateAllViews();
        const searchInput = document.getElementById("clientSearch");
        if (searchInput && searchInput.value.trim().length >= 2) searchClients();
        if (client.assignments.length === 0) {
            showNotification(`🚫 ${client.name} quedó sin plataformas y pasó a "Dados de Baja".`, "info");
        } else {
            showNotification(`✅ ${assignment.platform} removido correctamente`, "success");
        }
    });
}

function renewEditAssignment(assignmentIndex) {
    const client = appData.clients.find((c) => c.pin === editingClientPin);
    if (!client) return;

    const months = prompt("¿Cuántos meses agregar? (1, 2 o 3):", "1");
    if (!months || isNaN(months)) return;

    const monthsNum = parseInt(months, 10);
    if (monthsNum < 1) return;

    const assignment = client.assignments[assignmentIndex];
    const baseDate = parseLocalDate(assignment.expiryDate);
    baseDate.setHours(0, 0, 0, 0);

    const newEnd = calculateExpiryDate(baseDate, monthsNum);

    assignment.expiryDate = newEnd.toISOString();
    assignment.durationMonths = (assignment.durationMonths || 1) + monthsNum;
    assignment.durationDays = getExactDaysBetween(baseDate, newEnd);
    assignment.startDate = baseDate.toISOString();

    const renewFound = findAssignedProfile(client, assignment);
    if (renewFound) renewFound.profile.expiryDate = newEnd.toISOString();

    client.paymentDate = toLocalDateInputValue(new Date());

    saveData().then(() => {
        renderEditCurrentAssignments(client);
        updateAllViews();
        showNotification(`✅ ${assignment.platform} renovado ${monthsNum} mes(es) hasta ${formatDate(newEnd)}`, "success");
    });
}

function updateEditPlatformSelection() {
    const container = document.getElementById("editPlatformSelection");
    if (!container) return;
    container.innerHTML = "";

    const client = appData.clients.find((c) => c.pin === editingClientPin);
    const history = getClientPlatformHistory(client);

    const availableAccounts = appData.accounts.filter((acc) => acc.profiles.some(isProfileSellable));
    if (availableAccounts.length === 0) {
        container.innerHTML = '<p style="color: var(--text-secondary);">No hay perfiles disponibles para agregar.</p>';
        return;
    }

    const grouped = {};
    availableAccounts.forEach((acc) => {
        const key = platformHasSubtypes(acc.platform) ? `${acc.platform} - ${acc.deviceType}` : acc.platform;
        if (!grouped[key]) grouped[key] = [];
        grouped[key].push(acc);
    });

    Object.entries(grouped).forEach(([, accounts]) => {
        const platform = accounts[0].platform;
        const deviceType = accounts[0].deviceType;
        const availableCount = accounts.reduce(
            (sum, acc) => sum + acc.profiles.filter(isProfileSellable).length,
            0,
        );
        const safePlatform = escapeAttr(platform);
        const safeDevice = escapeAttr(deviceType || "");
        const isNewForClient = !history.includes(platform);

        const div = document.createElement("div");
        div.className = "card edit-pick-card";
        div.style.marginBottom = "12px";
        div.style.padding = "16px";
        div.innerHTML = `
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px; gap: 8px; flex-wrap: wrap;">
                <div style="display: flex; align-items: center; gap: 10px;">
                    <span style="font-size: 22px;">${platformIconInline(platform, 24)}</span>
                    <div>
                        <div style="font-weight: 700; font-size: 15px; display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">
                            <span>${platform}</span>
                            ${isNewForClient ? `<span class="badge badge-success" style="font-size: 10px; padding: 2px 7px;">🆕 Nueva para cliente</span>` : ""}
                        </div>
                        ${platformHasSubtypes(platform) ? `<span class="platform-subtype">${deviceType}</span>` : ""}
                    </div>
                </div>
                <span class="badge badge-success">${availableCount} disponibles</span>
            </div>
            <div style="display: flex; gap: 12px; align-items: flex-end; flex-wrap: wrap;">
                <div style="flex: 1; min-width: 130px;">
                    <label style="font-size: 12px;">Duración</label>
                    <select class="edit-duration-select" data-platform="${platform}" data-device="${deviceType}" onchange="updateEditPriceSummary();">
                        ${getDurationSelectOptionsHtml()}
                    </select>
                </div>
                <div style="flex: 1; min-width: 90px;">
                    <label style="font-size: 12px;">Cantidad</label>
                    <input type="number" class="edit-quantity-input" data-platform="${platform}" data-device="${deviceType}" value="1" min="1" max="${availableCount}" onchange="updateEditPriceSummary()">
                </div>
                <div>
                    <button type="button" class="btn btn-primary" onclick="addToEditCart(this, '${safePlatform}', '${safeDevice}', [${accounts.map((a) => a.id).join(",")}])">Agregar</button>
                </div>
            </div>
        `;
        container.appendChild(div);
    });
}

function addToEditCart(btn, platform, deviceType, accountIds) {
    const accounts = appData.accounts.filter((a) => accountIds.includes(a.id));
    const available = accounts.reduce(
        (sum, acc) => sum + acc.profiles.filter(isProfileSellable).length,
        0,
    );
    const container = btn.closest(".edit-pick-card");
    const durationMonths = parseInt(container.querySelector(".edit-duration-select").value, 10);
    const quantity = parseInt(container.querySelector(".edit-quantity-input").value, 10);

    if (quantity > available) {
        alert(`⚠️ Solo hay ${available} perfiles disponibles`);
        return;
    }

    const startDateInput = document.getElementById("editNewPlatformsStartDate");
    const startDate = startDateInput && startDateInput.value ? parseLocalDate(startDateInput.value) : new Date();
    const endDate = calculateExpiryDate(startDate, durationMonths);
    const exactDays = getExactDaysBetween(startDate, endDate);

    editCurrentCart.push({
        platform,
        deviceType,
        durationMonths,
        durationDays: exactDays,
        quantity,
        pricePerProfile: accounts[0].pricePerProfile,
        accountIds,
        startDate: startDate.toISOString(),
        endDate: endDate.toISOString(),
        isRenewal: false,
    });

    updateEditPriceSummary();
    btn.textContent = "✓ Agregado";
    btn.disabled = true;
    btn.classList.remove("btn-primary");
    btn.classList.add("btn-success");
}

function updateEditPriceSummary() {
    const summary = document.getElementById("editPriceSummary");
    const content = document.getElementById("editSummaryContent");
    if (!summary || !content) return;

    if (editCurrentCart.length === 0) {
        summary.style.display = "none";
        return;
    }

    const client = appData.clients.find((c) => c.pin === editingClientPin);
    summary.style.display = "block";
    const { html } = buildCartSummaryHtml(editCurrentCart, "TOTAL ADICIONAL A PAGAR", client, false, editClientSelectedPromos);
    content.innerHTML = html;
}

document.getElementById("editClientForm").addEventListener("submit", function (e) {
    e.preventDefault();

    const oldPin = document.getElementById("editClientOldPin").value;
    const newPin = document.getElementById("editClientPin").value.trim();
    const firstName = document.getElementById("editClientFirstName").value.trim();
    const lastName = document.getElementById("editClientLastName").value.trim();
    const editedPaymentDate = document.getElementById("editClientPaymentDate").value;

    if (!/^\d{4}$/.test(newPin)) {
        alert("⚠️ El PIN debe tener exactamente 4 dígitos numéricos");
        return;
    }

    if (newPin !== oldPin && appData.clients.some((c) => c.pin === newPin)) {
        alert("⚠️ Este PIN ya está en uso por otro cliente");
        return;
    }

    const client = appData.clients.find((c) => c.pin === oldPin);
    if (!client) {
        alert("⚠️ Error: Cliente no encontrado");
        return;
    }

    if (newPin !== oldPin) {
        appData.accounts.forEach((acc) => {
            acc.profiles.forEach((p) => {
                if (p.clientId === oldPin) p.clientId = newPin;
            });
        });
        if (expandedClientPins.has(oldPin)) {
            expandedClientPins.delete(oldPin);
            expandedClientPins.add(newPin);
        }
        client.pin = newPin;
    }

    client.firstName = firstName;
    client.lastName = lastName;
    client.name = `${firstName} ${lastName}`;

    if (editedPaymentDate && editedPaymentDate !== editingClientOriginalPaymentDate) {
        client.paymentDate = editedPaymentDate;
    }

    let newAssignments = [];
    let totalAdditional = 0;

    if (editCurrentCart.length > 0) {
        const pricing = evaluatePricing(editCurrentCart, client, false, editClientSelectedPromos);
        const newPlatformsStartInput = document.getElementById("editNewPlatformsStartDate");
        const startDateValue = newPlatformsStartInput && newPlatformsStartInput.value
            ? newPlatformsStartInput.value
            : toLocalDateInputValue(new Date());
        const startDate = parseLocalDate(startDateValue);
        const wasInactive = !isClientActive(client);

        for (const item of pricing.items) {
            const accounts = appData.accounts.filter((a) => item.accountIds.includes(a.id));
            const endDate = new Date(item.endDate);
            let assignedCount = 0;

            for (const acc of accounts) {
                if (assignedCount >= item.quantity) break;
                for (let i = acc.profiles.length - 1; i >= 0; i--) {
                    if (isProfileSellable(acc.profiles[i]) && assignedCount < item.quantity) {
                        acc.profiles[i].occupied = true;
                        acc.profiles[i].clientId = client.pin;
                        acc.profiles[i].expiryDate = endDate.toISOString();

                        newAssignments.push({
                            platform: item.platform,
                            deviceType: item.deviceType,
                            accountEmail: acc.email,
                            password: acc.password,
                            profileNumber: acc.profiles[i].number,
                            durationMonths: item.durationMonths,
                            durationDays: item.durationDays,
                            expiryDate: endDate.toISOString(),
                            startDate: startDate.toISOString(),
                        });
                        assignedCount++;
                    }
                }
            }
        }

        totalAdditional = pricing.grandTotal;
        if (!client.assignments) client.assignments = [];
        client.assignments.push(...newAssignments);
        client.active = true;
        delete client.deactivatedAt;

        recordClientPlatformHistory(client, newAssignments.map((a) => a.platform), pricing.appliedPromos);

        if (wasInactive) {
            client.paymentDate = startDateValue;
            client.totalPaid = totalAdditional;
        } else {
            const hasActiveAssignments = client.assignments.some((ass) => {
                const daysLeft = getDaysRemaining(ass.expiryDate);
                return daysLeft > 0 && !newAssignments.includes(ass);
            });
            client.totalPaid = hasActiveAssignments ? (client.totalPaid || 0) + totalAdditional : totalAdditional;
        }
    }

    saveData().then(() => {
        if (editCurrentCart.length > 0) {
            showEditRegistrationResult(client.pin, newAssignments, totalAdditional, client.name);
            editCurrentCart = [];
            updateAllViews();
        } else {
            closeModal("editClientModal");
            updateAllViews();
            showNotification("✅ Datos del cliente actualizados correctamente", "success");
        }
    });
});

function showEditRegistrationResult(pin, assignments, total, fullName) {
    document.getElementById("editClientForm").style.display = "none";
    document.getElementById("editRegistrationResult").style.display = "block";
    document.getElementById("editGeneratedPin").textContent = pin;

    const container = document.getElementById("editAssignedProfiles");
    container.innerHTML = `
        <div style="text-align: center; margin-bottom: 18px;">
            <h4 style="color: var(--text-primary); margin-bottom: 4px;">${fullName}</h4>
            <p style="color: var(--text-secondary); font-size: 13.5px;">Plataformas agregadas exitosamente</p>
        </div>
        <div class="summary-box" style="margin-bottom: 18px;">
            <div class="summary-row" style="border: none; margin: 0; padding: 0;">
                <span>Total Adicional Pagado:</span>
                <span style="color: #fb7185; font-family: var(--font-mono); font-size: 20px; font-weight: 800;">$${total.toFixed(2)}</span>
            </div>
        </div>
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px;">
            <h4 style="color: var(--accent-primary); margin: 0;">📋 Nuevos Perfiles Asignados</h4>
            <button type="button" class="btn-copy-sm" onclick="copyAllClientCredentials('${pin}')">📋 Copiar Todo</button>
        </div>
    `;

    const client = appData.clients.find((c) => c.pin === pin);
    assignments.forEach((ass) => {
        const origIdx = client ? client.assignments.indexOf(ass) : -1;
        const div = document.createElement("div");
        div.className = "client-result";
        div.innerHTML = `
            <div style="display: flex; justify-content: space-between; align-items: start; gap: 10px;">
                <div>
                    <strong style="font-size: 16px;">${platformIconInline(ass.platform, 20)} ${ass.platform}</strong>
                    ${platformHasSubtypes(ass.platform) ? `<span class="platform-subtype" style="margin-left: 6px;">${ass.deviceType}</span>` : ""}
                    <div style="font-size: 12px; color: var(--text-secondary); margin-top: 4px;">Perfil #${ass.profileNumber} • ${ass.durationMonths} mes${ass.durationMonths > 1 ? "es" : ""}</div>
                </div>
                ${origIdx >= 0 ? `<button type="button" class="btn-copy-sm" onclick="copyAssignmentCredentials('${pin}', ${origIdx})">📋 Copiar</button>` : ""}
            </div>
            <div style="margin-top: 10px; padding-top: 10px; border-top: 1px solid var(--border-subtle); font-size: 13px;">
                <div style="margin-bottom: 4px; font-family: var(--font-mono);">📧 ${ass.accountEmail}</div>
                <div style="margin-bottom: 4px; font-family: var(--font-mono);">🔑 ${ass.password}</div>
                <div style="color: var(--warning); margin-top: 8px; font-weight: 600;">
                    ⏰ Vence: <span class="date-display">${formatDate(ass.expiryDate)}</span> (${ass.durationDays} días)
                </div>
            </div>
        `;
        container.appendChild(div);
    });
}

function deleteCurrentClient() {
    if (!editingClientPin) {
        alert("⚠️ Error: No se ha seleccionado ningún cliente");
        return;
    }

    if (!confirm("⚠️ ¿ESTÁS SEGURO?\n\nEsta acción liberará todos los perfiles ocupados por este cliente y eliminará todos sus datos permanentemente.\n\n¿Deseas continuar?")) {
        return;
    }

    appData.accounts.forEach((acc) => {
        acc.profiles.forEach((p) => {
            if (p.clientId === editingClientPin) {
                p.occupied = false;
                p.clientId = null;
                p.expiryDate = null;
            }
        });
    });

    expandedClientPins.delete(editingClientPin);
    appData.clients = appData.clients.filter((c) => c.pin !== editingClientPin);
    saveData().then(() => {
        closeModal("editClientModal");
        updateAllViews();
        showNotification("✅ Cliente eliminado y perfiles liberados correctamente", "success");
    });
}

// =========================================================
// Renovar / Reactivar Suscripción (integrado al Motor de Promos)
// =========================================================

function renewClient(pin) {
    const client = appData.clients.find((c) => c.pin === pin);
    if (!client) return;

    currentRenewPin = pin;
    selectedRenewalMonths = 1;

    const modalTitle = document.getElementById("renewModalTitle");
    if (modalTitle) {
        modalTitle.textContent = isClientActive(client) ? "🔄 Renovar Suscripción" : "🔄 Reactivar Cliente";
    }

    document.getElementById("renewClientName").textContent = client.name;
    document.getElementById("renewClientPin").textContent = client.pin;

    document.querySelectorAll(".renewal-option").forEach((opt) => opt.classList.remove("selected"));
    document.getElementById("renewOption1").classList.add("selected");
    document.getElementById("selectedRenewalMonths").value = "1";

    initSelectedPromosForContext(renewSelectedPromos, client, false);
    renderDynamicDiscountInfoBox();
    renderPromoToggleStrip("renewPromosBar", client, false, renewSelectedPromos, "toggleRenewPromo");

    renderRenewExistingList(client);
    renderRenewAddList(client);
    calculateAndShowRenewalCost();

    openModal("renewClientModal");
}

function renderRenewExistingList(client) {
    const container = document.getElementById("renewExistingList");
    container.innerHTML = "";

    if (!isClientActive(client)) {
        container.innerHTML = '<div class="info-box info-box-muted" style="margin-bottom: 12px;">Este cliente está dado de baja. Tildá abajo las plataformas que quiere contratar para reactivarlo.</div>';
        return;
    }

    client.assignments.forEach((ass, idx) => {
        const row = document.createElement("label");
        row.className = "renew-item-row checked";
        row.innerHTML = `
            <div class="renew-item-info">
                <strong>${platformIconInline(ass.platform, 18)} ${ass.platform}</strong>
                ${platformHasSubtypes(ass.platform) ? `<span class="platform-subtype" style="margin-left:6px;">${ass.deviceType}</span>` : ""}
                <div style="font-size: 12px; color: var(--text-secondary); margin-top: 2px;">Perfil #${ass.profileNumber} • Vence: ${formatDate(ass.expiryDate)}</div>
            </div>
            <input type="checkbox" class="renew-existing-checkbox" data-idx="${idx}" checked
                onchange="this.closest('.renew-item-row').classList.toggle('checked', this.checked); calculateAndShowRenewalCost();">
        `;
        container.appendChild(row);
    });
}

function renderRenewAddList(client) {
    const container = document.getElementById("renewAddList");
    container.innerHTML = "";

    const history = getClientPlatformHistory(client);
    const availableAccounts = appData.accounts.filter((acc) => acc.profiles.some(isProfileSellable));
    if (availableAccounts.length === 0) {
        container.innerHTML = '<p style="color: var(--text-secondary); margin-bottom: 15px;">No hay perfiles disponibles para agregar.</p>';
        return;
    }

    const grouped = {};
    availableAccounts.forEach((acc) => {
        const key = platformHasSubtypes(acc.platform) ? `${acc.platform} - ${acc.deviceType}` : acc.platform;
        if (!grouped[key]) grouped[key] = [];
        grouped[key].push(acc);
    });

    Object.entries(grouped).forEach(([, accounts]) => {
        const platform = accounts[0].platform;
        const deviceType = accounts[0].deviceType || "";
        const availableCount = accounts.reduce(
            (sum, acc) => sum + acc.profiles.filter(isProfileSellable).length,
            0,
        );
        const accountIds = accounts.map((a) => a.id).join(",");
        const isNewForClient = !history.includes(platform);

        const row = document.createElement("div");
        row.className = "renew-item-row";
        row.innerHTML = `
            <div class="renew-item-info">
                <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">
                    <strong>${platformIconInline(platform, 18)} ${platform}</strong>
                    ${platformHasSubtypes(platform) ? `<span class="platform-subtype">${deviceType}</span>` : ""}
                    ${isNewForClient ? `<span class="badge badge-success" style="font-size: 10px; padding: 2px 7px;">🆕 1ra vez</span>` : ""}
                </div>
                <div style="font-size: 12px; color: var(--text-secondary); margin-top: 2px;">${availableCount} disponibles</div>
            </div>
            <input type="number" class="renew-add-qty" data-platform="${platform}" data-device="${deviceType}" data-account-ids="${accountIds}" value="1" min="1" max="${availableCount}" disabled style="width: 58px; text-align: center; margin-right: 8px;" onchange="calculateAndShowRenewalCost()">
            <input type="checkbox" class="renew-add-checkbox" data-platform="${platform}" data-device="${deviceType}" data-account-ids="${accountIds}"
                onchange="
                    const row = this.closest('.renew-item-row');
                    const qtyInput = row.querySelector('.renew-add-qty');
                    qtyInput.disabled = !this.checked;
                    row.classList.toggle('checked', this.checked);
                    calculateAndShowRenewalCost();
                ">
        `;
        container.appendChild(row);
    });
}

function selectRenewalMonths(months) {
    selectedRenewalMonths = months;
    const input = document.getElementById("selectedRenewalMonths");
    if (input) input.value = months;

    document.querySelectorAll(".renewal-option").forEach((opt) => opt.classList.remove("selected"));
    const selectedOpt = document.getElementById("renewOption" + months);
    if (selectedOpt) selectedOpt.classList.add("selected");

    calculateAndShowRenewalCost();
}

function buildRenewalPricingItems(client, months) {
    const renewChecks = Array.from(document.querySelectorAll(".renew-existing-checkbox:checked"));
    const renewIdxs = renewChecks.map((el) => parseInt(el.dataset.idx, 10));
    const renewAssignments = renewIdxs.map((idx) => (client.assignments || [])[idx]).filter(Boolean);

    const addChecks = Array.from(document.querySelectorAll(".renew-add-checkbox:checked"));
    const items = [];

    renewAssignments.forEach((ass) => {
        const account = appData.accounts.find((a) =>
            a.platform === ass.platform &&
            (!platformHasSubtypes(ass.platform) || a.deviceType === ass.deviceType)
        );
        items.push({
            platform: ass.platform,
            deviceType: ass.deviceType,
            durationMonths: months,
            quantity: 1,
            pricePerProfile: account ? account.pricePerProfile : 0,
            isRenewal: true,
        });
    });

    addChecks.forEach((chk) => {
        const platform = chk.dataset.platform;
        const deviceType = chk.dataset.device || null;
        const qtyInput = chk.closest(".renew-item-row").querySelector(".renew-add-qty");
        const qty = parseInt(qtyInput.value, 10) || 1;
        const account = appData.accounts.find((a) =>
            a.platform === platform &&
            (!platformHasSubtypes(platform) || a.deviceType === deviceType)
        );
        items.push({
            platform,
            deviceType,
            durationMonths: months,
            quantity: qty,
            pricePerProfile: account ? account.pricePerProfile : 0,
            isRenewal: false,
        });
    });

    return { items, renewAssignments, addChecks };
}

function calculateAndShowRenewalCost() {
    const client = appData.clients.find((c) => c.pin === currentRenewPin);
    if (!client) return;

    const months = selectedRenewalMonths;
    const { items, renewAssignments } = buildRenewalPricingItems(client, months);
    const pricing = evaluatePricing(items, client, false, renewSelectedPromos);
    renewalCostPreview = pricing.grandTotal;

    const refAssignments = (renewAssignments && renewAssignments.length > 0) ? renewAssignments : (client.assignments || []);
    const baseDate = (refAssignments && refAssignments.length > 0)
        ? new Date(Math.max(...refAssignments.map((a) => parseLocalDate(a.expiryDate).getTime())))
        : new Date();
    baseDate.setHours(0, 0, 0, 0);

    const currentExpiryEl = document.getElementById("renewCurrentExpiry");
    if (currentExpiryEl) currentExpiryEl.textContent = formatDate(baseDate);

    const summary = document.getElementById("renewalSummary");
    if (!pricing.subtotal || pricing.subtotal === 0) {
        summary.style.display = "none";
        return;
    }

    summary.style.display = "block";
    const newEnd = calculateExpiryDate(baseDate, months);

    let discountHtml = "";
    pricing.discountBreakdown.forEach((d) => {
        const icon = d.source === "custom_promo" ? "🏷️" : d.source === "base_time" ? "⏰" : "🎉";
        discountHtml += `
            <div class="detail-row" style="color: ${d.color}">
                <span class="detail-label" style="color: ${d.color};">${icon} ${d.label}:</span>
                <span class="detail-value" style="font-family: var(--font-mono); color: ${d.color};">-$${d.amount.toFixed(2)}</span>
            </div>
        `;
    });

    summary.innerHTML = `
        <h4 style="margin-bottom: 12px; color: var(--accent-primary)">💰 Resumen de Renovación</h4>
        <div class="detail-row">
            <span class="detail-label">Plataformas incluidas:</span>
            <span class="detail-value">${pricing.distinctPlatforms} (${pricing.totalProfiles} perfil${pricing.totalProfiles === 1 ? "" : "es"})</span>
        </div>
        <div class="detail-row">
            <span class="detail-label">Duración:</span>
            <span class="detail-value">${months} mes${months > 1 ? "es" : ""}</span>
        </div>
        <div class="detail-row">
            <span class="detail-label">Subtotal:</span>
            <span class="detail-value" style="font-family: var(--font-mono);">$${pricing.subtotal.toFixed(2)}</span>
        </div>
        ${discountHtml}
        <div class="detail-row" style="border-top: 1.5px solid var(--accent-primary); padding-top: 10px; margin-top: 8px;">
            <span class="detail-label" style="font-size: 15px; font-weight: 700; color: var(--text-primary);">TOTAL A COBRAR:</span>
            <span class="detail-value" style="font-size: 22px; font-weight: 800; font-family: var(--font-mono); color: #fb7185;">$${pricing.grandTotal.toFixed(2)}</span>
        </div>
        <div class="detail-row" style="margin-top: 10px;">
            <span class="detail-label">Nueva fecha de vencimiento:</span>
            <span class="detail-value" style="color: var(--accent-success); font-weight: 700;">${formatDate(newEnd)}</span>
        </div>
    `;
}

function confirmRenewal() {
    const months = selectedRenewalMonths;
    if (!months || isNaN(months) || months < 1 || months > 3) {
        alert("⚠️ Selecciona una duración válida (1, 2 o 3 meses)");
        return;
    }

    const client = appData.clients.find((c) => c.pin === currentRenewPin);
    if (!client) {
        alert("⚠️ Error: Cliente no encontrado");
        return;
    }

    const wasInactive = !isClientActive(client);
    const { items, renewAssignments, addChecks } = buildRenewalPricingItems(client, months);

    if (renewAssignments.length === 0 && addChecks.length === 0) {
        alert("⚠️ Tildá al menos una plataforma para renovar o para agregar.");
        return;
    }

    const addItems = [];
    for (const chk of addChecks) {
        const platform = chk.dataset.platform;
        const deviceType = chk.dataset.device || null;
        const accountIds = chk.dataset.accountIds.split(",").filter(Boolean).map(Number);
        const qtyInput = chk.closest(".renew-item-row").querySelector(".renew-add-qty");
        const qty = parseInt(qtyInput.value, 10) || 1;

        const accounts = appData.accounts.filter((a) => accountIds.includes(a.id));
        const available = accounts.reduce((sum, acc) => sum + acc.profiles.filter(isProfileSellable).length, 0);
        if (qty > available) {
            alert(`⚠️ Solo hay ${available} perfil(es) disponible(s) de ${platform}${deviceType ? " (" + deviceType + ")" : ""}`);
            return;
        }
        addItems.push({ platform, deviceType, qty, accounts });
    }

    const pricing = evaluatePricing(items, client, false, renewSelectedPromos);
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const refAssignments = renewAssignments.length > 0 ? renewAssignments : (client.assignments || []);
    const baseDate = (refAssignments && refAssignments.length > 0)
        ? new Date(Math.max(...refAssignments.map((a) => parseLocalDate(a.expiryDate).getTime())))
        : new Date(today);
    baseDate.setHours(0, 0, 0, 0);

    const newEnd = calculateExpiryDate(baseDate, months);
    const durationDays = getExactDaysBetween(baseDate, newEnd);

    const discountSummaryLines = pricing.discountBreakdown
        .map((d) => `Descuento: -$${d.amount.toFixed(2)} (${d.label})`)
        .join("\n");

    const confirmMessage = `¿Confirmar ${wasInactive ? "reactivación" : "renovación"}?\n\n` +
        `Cliente: ${client.name}\n` +
        `Plataformas incluidas: ${pricing.distinctPlatforms} (${pricing.totalProfiles} perfiles)\n` +
        `Desde: ${formatDate(baseDate)}\n` +
        `Duración: ${months} mes(es)\n` +
        (pricing.totalDiscount > 0 ? `Subtotal: $${pricing.subtotal.toFixed(2)}\n${discountSummaryLines}\n` : "") +
        `Monto a cobrar: $${pricing.grandTotal.toFixed(2)}\n` +
        `Nueva fecha de vencimiento: ${formatDate(newEnd)}\n\n` +
        `¿Proceder?`;

    if (!confirm(confirmMessage)) return;

    client.totalPaid = pricing.grandTotal;
    client.paymentDate = toLocalDateInputValue(today);
    if (!client.assignments) client.assignments = [];

    renewAssignments.forEach((ass) => {
        ass.expiryDate = newEnd.toISOString();
        ass.durationMonths = months;
        ass.startDate = baseDate.toISOString();
        ass.durationDays = durationDays;

        const found = findAssignedProfile(client, ass);
        if (found) found.profile.expiryDate = newEnd.toISOString();
    });

    const newlyAddedPlatforms = [];
    addItems.forEach((item) => {
        let remaining = item.qty;
        for (const account of item.accounts) {
            if (remaining <= 0) break;
            const freeProfiles = account.profiles.filter(isProfileSellable);
            for (const profile of freeProfiles) {
                if (remaining <= 0) break;
                profile.occupied = true;
                profile.clientId = client.pin;
                profile.expiryDate = newEnd.toISOString();

                client.assignments.push({
                    platform: item.platform,
                    deviceType: item.deviceType,
                    accountEmail: account.email,
                    password: account.password,
                    profileNumber: profile.number,
                    durationMonths: months,
                    durationDays,
                    startDate: baseDate.toISOString(),
                    expiryDate: newEnd.toISOString(),
                });
                newlyAddedPlatforms.push(item.platform);
                remaining--;
            }
        }
    });

    recordClientPlatformHistory(
        client,
        [...renewAssignments.map((a) => a.platform), ...newlyAddedPlatforms],
        pricing.appliedPromos
    );

    client.active = true;
    delete client.deactivatedAt;

    saveData().then(() => {
        closeModal("renewClientModal");
        updateAllViews();
        showNotification(
            `✅ ${wasInactive ? "Cliente reactivado" : "Suscripción renovada"}\n💰 Cobrado: $${pricing.grandTotal.toFixed(2)}\n📅 Vence: ${formatDate(newEnd)}`,
            "success"
        );
    });
}

// =========================================================
// Notificaciones Toast
// =========================================================

function showNotification(message, type) {
    const container = document.getElementById("toastContainer");
    if (!container) return;

    const toast = document.createElement("div");
    const toastType = type === "danger" ? "toast-danger" : type === "info" ? "toast-info" : "toast-success";
    toast.className = `toast ${toastType}`;
    toast.innerHTML = message.replace(/\n/g, "<br>");
    container.appendChild(toast);

    setTimeout(() => {
        toast.classList.add("leaving");
        setTimeout(() => toast.remove(), 260);
    }, 3400);
}

// =========================================================
// Dashboard
// =========================================================

function updateDashboard() {
    const now = new Date();
    const currentMonth = now.getMonth();
    const currentYear = now.getFullYear();

    const banner = document.getElementById("currentMonthBanner");
    if (banner) banner.textContent = `💰 Flujo de Caja de ${MONTH_NAMES[currentMonth]} ${currentYear}`;

    const monthlyIncome = calculateMonthlyIncome(currentMonth, currentYear);
    const monthlyCosts = calculateMonthlyCosts();
    const netCash = monthlyIncome - monthlyCosts;

    const cashInHand = document.getElementById("cashInHand");
    const monthlyCostsEl = document.getElementById("monthlyCosts");
    const netCashFlow = document.getElementById("netCashFlow");

    if (cashInHand) cashInHand.textContent = "$" + monthlyIncome.toFixed(2);
    if (monthlyCostsEl) monthlyCostsEl.textContent = "$" + monthlyCosts.toFixed(2);
    if (netCashFlow) netCashFlow.textContent = (netCash >= 0 ? "+" : "") + "$" + netCash.toFixed(2);

    const netCard = document.getElementById("netCashCard");
    const netText = document.getElementById("netCashText");

    if (netCard && netText) {
        if (netCash >= 0) {
            netCard.className = "stat-card success";
            netText.textContent = "✅ Tienes ganancia este mes";
        } else {
            netCard.className = "stat-card danger";
            netText.textContent = "⚠️ Estás en números rojos";
        }
    }

    const activeClients = appData.clients.filter(isClientActive);
    const inactiveCount = appData.clients.length - activeClients.length;

    const totalClientsEl = document.getElementById("totalClients");
    if (totalClientsEl) totalClientsEl.textContent = activeClients.length;

    const inactiveSubtext = document.getElementById("inactiveClientsSubtext");
    if (inactiveSubtext) {
        inactiveSubtext.textContent = inactiveCount > 0
            ? `${inactiveCount} cliente${inactiveCount === 1 ? "" : "s"} dado${inactiveCount === 1 ? "" : "s"} de baja`
            : "Todos con plataformas activas";
    }

    const alertsContainer = document.getElementById("alertsContainer");
    if (!alertsContainer) return;

    const allExpiring = activeClients
        .filter((c) => {
            const days = getClientDaysLeft(c);
            return days !== null && days <= 10;
        })
        .sort((a, b) => getClientDaysLeft(a) - getClientDaysLeft(b));

    if (allExpiring.length === 0) {
        alertsContainer.innerHTML = `
            <div class="empty-state">
                <div class="empty-state-icon">🎉</div>
                <p>No hay alertas pendientes</p>
            </div>`;
    } else {
        alertsContainer.innerHTML = "";
        allExpiring.forEach((client) => {
            const days = getClientDaysLeft(client);
            const status = getStatusByDays(days);
            const nearestAss = client.assignments.reduce((nearest, a) =>
                getDaysRemaining(a.expiryDate) < getDaysRemaining(nearest.expiryDate) ? a : nearest
            );

            const alertEl = document.createElement("div");
            alertEl.className = "expiry-alert-card";
            alertEl.style.borderLeftColor = `var(--${status.color})`;
            alertEl.title = "Click para ver ficha de este cliente";
            alertEl.onclick = () => showClientInClientsSection(client.pin);
            alertEl.innerHTML = `
                <div style="display: flex; justify-content: space-between; align-items: center; gap: 12px;">
                    <div>
                        <strong style="font-size: 15.5px;">${client.name}</strong>
                        <div style="color: var(--text-secondary); font-size: 12.5px; margin-top: 3px;">
                            <span style="font-family: var(--font-mono); color: #fda4af;">PIN ${client.pin}</span> •
                            ${platformIconInline(nearestAss.platform, 14)} ${nearestAss.platform} vence antes (${formatDate(nearestAss.expiryDate)})
                        </div>
                    </div>
                    <span class="badge ${status.class}">${formatDaysBadge(days)}</span>
                </div>
            `;
            alertsContainer.appendChild(alertEl);
        });
    }

    const dashboardAccounts = document.getElementById("dashboardAccounts");
    if (!dashboardAccounts) return;
    dashboardAccounts.innerHTML = "";

    const summary = {};
    appData.accounts.forEach((acc) => {
        const key = platformHasSubtypes(acc.platform) ? `${acc.platform} - ${acc.deviceType}` : acc.platform;
        if (!summary[key]) {
            summary[key] = { total: 0, available: 0, occupied: 0, blocked: 0, config: getPlatformConfig(acc.platform), platform: acc.platform };
        }
        summary[key].total += acc.maxProfiles;
        summary[key].available += acc.profiles.filter(isProfileSellable).length;
        summary[key].occupied += acc.profiles.filter((p) => p.occupied).length;
        summary[key].blocked += acc.profiles.filter((p) => !p.occupied && p.blocked).length;
    });

    Object.entries(summary).forEach(([key, data]) => {
        const pct = data.total > 0 ? Math.round((data.occupied / data.total) * 100) : 0;
        const card = document.createElement("div");
        card.className = "platform-card";
        card.innerHTML = `
            <div class="platform-header" style="margin-bottom: 10px;">
                <div class="platform-name">
                    ${platformIconHtml(data.config, data.platform)}
                    <div style="font-size: 14px;">${key}</div>
                </div>
            </div>
            <div style="text-align: center; margin: 12px 0;">
                <div style="font-size: 34px; font-weight: 800; font-family: var(--font-mono); color: ${data.available > 0 ? "#60a5fa" : "#fb7185"};">${data.available}</div>
                <div style="color: var(--text-secondary); font-size: 12px;">disponibles de ${data.total}</div>
            </div>
            <div style="height: 6px; background: rgba(255,255,255,0.06); border-radius: 999px; overflow: hidden; margin: 10px 0;">
                <div style="height: 100%; width: ${pct}%; background: linear-gradient(90deg, var(--accent-primary), var(--accent-danger)); border-radius: 999px;"></div>
            </div>
            <div style="text-align: center; font-size: 12px; color: var(--text-muted);">
                Ocupados: ${data.occupied} (${pct}%)${data.blocked > 0 ? ` • 🔒 Sin vender: ${data.blocked}` : ""}
            </div>
        `;
        dashboardAccounts.appendChild(card);
    });

    updateNavBadges();
}

// =========================================================
// Mi Caja / Finanzas
// =========================================================

function updateFinanceView() {
    const banner = document.getElementById("financeMonthBanner");
    if (banner) banner.textContent = `💰 Flujo de Caja de ${MONTH_NAMES[selectedMonth]} ${selectedYear}`;

    const monthlyIncome = calculateMonthlyIncome(selectedMonth, selectedYear);
    const monthlyCosts = calculateMonthlyCosts();
    const netCash = monthlyIncome - monthlyCosts;

    const selectedMonthIncome = document.getElementById("selectedMonthIncome");
    const selectedMonthCosts = document.getElementById("selectedMonthCosts");
    const selectedMonthNet = document.getElementById("selectedMonthNet");

    if (selectedMonthIncome) selectedMonthIncome.textContent = "$" + monthlyIncome.toFixed(2);
    if (selectedMonthCosts) selectedMonthCosts.textContent = "$" + monthlyCosts.toFixed(2);
    if (selectedMonthNet) selectedMonthNet.textContent = (netCash >= 0 ? "+" : "") + "$" + netCash.toFixed(2);

    const netCard = document.getElementById("selectedNetCard");
    if (netCard) {
        netCard.className = netCash >= 0 ? "stat-card success" : "stat-card danger";
    }

    const breakdown = document.getElementById("platformBreakdown");
    if (!breakdown) return;

    const time3mFactor = 1 - (getBaseTime3mDiscount().rate || 0);
    let html = "";
    const platformIncome = {};
    appData.clients.forEach((client) => {
        if (isPaymentInSelectedMonth(client.paymentDate) && isClientActive(client)) {
            client.assignments.forEach((ass) => {
                if (!platformIncome[ass.platform]) platformIncome[ass.platform] = 0;
                const acc = appData.accounts.find(
                    (a) => a.email === ass.accountEmail && a.platform === ass.platform,
                );
                if (acc) {
                    const months = ass.durationMonths || 1;
                    const price = acc.pricePerProfile * months * (months === 3 ? time3mFactor : 1);
                    platformIncome[ass.platform] += price;
                }
            });
        }
    });

    const platformCosts = {};
    appData.accounts.forEach((acc) => {
        if (!platformCosts[acc.platform]) platformCosts[acc.platform] = 0;
        platformCosts[acc.platform] += acc.cost;
    });

    const allPlatforms = [...new Set([...Object.keys(platformIncome), ...Object.keys(platformCosts)])];

    if (allPlatforms.length === 0) {
        html = '<p style="color: var(--text-secondary);">No hay datos para este mes</p>';
    } else {
        html += '<div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 14px;">';

        allPlatforms.forEach((platform) => {
            const income = platformIncome[platform] || 0;
            const cost = platformCosts[platform] || 0;
            const profit = income - cost;

            html += `
                <div class="finance-card" style="border-color: ${profit >= 0 ? "rgba(16, 185, 129, 0.35)" : "rgba(244, 63, 94, 0.35)"};">
                    <div class="finance-title">
                        <span>${platformIconInline(platform, 22)}</span>
                        <span>${platform}</span>
                    </div>
                    <div class="finance-row">
                        <span>Ingresos del mes:</span>
                        <strong style="color: #60a5fa; font-family: var(--font-mono);">$${income.toFixed(2)}</strong>
                    </div>
                    <div class="finance-row">
                        <span>Costo mensual:</span>
                        <strong style="color: #fb7185; font-family: var(--font-mono);">$${cost.toFixed(2)}</strong>
                    </div>
                    <div class="finance-row total" style="border-top-color: ${profit >= 0 ? "var(--success)" : "var(--accent-danger)"};">
                        <span>Ganancia:</span>
                        <strong style="color: ${profit >= 0 ? "#34d399" : "#fb7185"}; font-family: var(--font-mono); font-size: 16px;">
                            ${profit >= 0 ? "+" : ""}$${profit.toFixed(2)}
                        </strong>
                    </div>
                </div>
            `;
        });

        html += "</div>";
    }

    breakdown.innerHTML = html;

    const select = document.getElementById("paymentAccount");
    if (!select) return;

    select.innerHTML = '<option value="">Selecciona una cuenta...</option>';

    const subtypeAccountsByPlatform = {};
    const otherAccounts = [];

    appData.accounts.forEach((acc) => {
        if (platformHasSubtypes(acc.platform)) {
            if (!subtypeAccountsByPlatform[acc.platform]) subtypeAccountsByPlatform[acc.platform] = {};
            if (!subtypeAccountsByPlatform[acc.platform][acc.email]) subtypeAccountsByPlatform[acc.platform][acc.email] = [];
            subtypeAccountsByPlatform[acc.platform][acc.email].push(acc);
        } else {
            otherAccounts.push(acc);
        }
    });

    Object.entries(subtypeAccountsByPlatform).forEach(([platform, byEmail]) => {
        const platformGroup = document.createElement("optgroup");
        platformGroup.label = `${getPlatformConfig(platform).icon} ${platform} (por cuenta de correo)`;
        Object.entries(byEmail).forEach(([email, accounts]) => {
            const totalCost = accounts.reduce((sum, a) => sum + a.cost, 0);
            const types = accounts.map((a) => a.deviceType).join(" + ");
            const option = document.createElement("option");
            option.value = accounts[0].id;
            option.dataset.subtypeGroup = JSON.stringify(accounts.map((a) => a.id));
            option.textContent = `${email} (${types}) - $${totalCost.toFixed(2)}/mes`;
            platformGroup.appendChild(option);
        });
        select.appendChild(platformGroup);
    });

    if (otherAccounts.length > 0) {
        const otherGroup = document.createElement("optgroup");
        otherGroup.label = "📺 Otras Plataformas";
        otherAccounts.forEach((acc) => {
            const option = document.createElement("option");
            option.value = acc.id;
            option.textContent = `${acc.platform} - ${acc.email} ($${acc.cost.toFixed(2)}/mes)`;
            otherGroup.appendChild(option);
        });
        select.appendChild(otherGroup);
    }

    const list = document.getElementById("paymentList");
    if (!list) return;

    const sorted = [...appData.payments].sort((a, b) => parseLocalDate(b.date) - parseLocalDate(a.date));

    if (sorted.length === 0) {
        list.innerHTML = '<p style="color: var(--text-muted); margin-top: 16px; font-size: 13px;">No hay pagos registrados</p>';
    } else {
        list.innerHTML = '<h4 style="margin: 18px 0 10px; font-size: 13.5px; color: var(--accent-primary);">Últimos Pagos</h4>';
        sorted.slice(0, 5).forEach((pay) => {
            const div = document.createElement("div");
            div.style.cssText = "padding: 11px 14px; background: var(--bg-secondary); border-radius: 10px; margin-bottom: 8px; font-size: 13px; border: 1px solid var(--border-subtle); border-left: 3px solid var(--accent-danger);";
            div.innerHTML = `
                <div style="display: flex; justify-content: space-between; margin-bottom: 3px;">
                    <strong>${pay.platform}</strong>
                    <span style="color: #fb7185; font-weight: 700; font-family: var(--font-mono);">-$${pay.amount.toFixed(2)}</span>
                </div>
                <div style="color: var(--text-secondary); font-size: 11.5px;">
                    ${pay.email} • <span class="date-display">${formatDate(pay.date)}</span>
                </div>
            `;
            list.appendChild(div);
        });
    }

    const upcoming = document.getElementById("upcomingPayments");
    if (!upcoming) return;

    const nextPayments = appData.accounts
        .map((a) => ({ ...a, daysLeft: getDaysRemaining(a.nextPayment) }))
        .sort((a, b) => a.daysLeft - b.daysLeft)
        .slice(0, 6);

    if (nextPayments.length > 0) {
        upcoming.innerHTML = "";
        nextPayments.forEach((acc) => {
            const borderColor = acc.daysLeft <= 3 ? "var(--accent-danger)" : acc.daysLeft <= 7 ? "var(--warning)" : "var(--accent-primary)";
            const div = document.createElement("div");
            div.style.cssText = `padding: 12px 14px; background: var(--bg-secondary); border-radius: 10px; margin-bottom: 9px; font-size: 12.5px; border: 1px solid var(--border-subtle); border-left: 3px solid ${borderColor};`;
            div.innerHTML = `
                <div style="display: flex; justify-content: space-between; gap: 8px;">
                    <span style="font-weight: 600;">${platformIconInline(acc.platform, 15)} ${acc.platform} ${platformHasSubtypes(acc.platform) ? `(${acc.deviceType})` : ""}</span>
                    <span style="color: ${borderColor}; font-weight: 700; font-family: var(--font-mono);">
                        ${formatDaysBadge(acc.daysLeft)}
                    </span>
                </div>
                <div style="color: var(--text-secondary); margin-top: 6px; display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap;">
                    <span><strong style="font-family: var(--font-mono);">$${acc.cost.toFixed(2)}</strong> • <span class="date-display">${formatDate(acc.nextPayment)}</span></span>
                    <button type="button" class="btn btn-danger" onclick="quickPayAccount(${acc.id})" style="padding: 5px 10px; font-size: 11px; white-space: nowrap;">
                        💳 Marcar Pagado
                    </button>
                </div>
            `;
            upcoming.appendChild(div);
        });
    } else {
        upcoming.innerHTML = '<p style="color: var(--text-muted); font-size: 13px;">No hay pagos pendientes</p>';
    }
}

function quickPayAccount(accountId) {
    const account = appData.accounts.find((a) => a.id === accountId);
    if (!account) return;

    const label = `${account.platform}${platformHasSubtypes(account.platform) ? " (" + account.deviceType + ")" : ""} — ${account.email}`;
    const amountStr = prompt(`💳 Registrar pago de:\n${label}\n\nMonto a pagar:`, account.cost.toFixed(2));
    if (amountStr === null) return;

    const amount = parseFloat(amountStr);
    if (isNaN(amount) || amount <= 0) {
        alert("⚠️ Monto inválido");
        return;
    }

    const today = new Date();
    const dateStr = toLocalDateInputValue(today);
    const nextPaymentDate = calculateExpiryDate(today, 1);
    const nextPayment = toLocalDateInputValue(nextPaymentDate);

    appData.payments.push({
        id: Date.now(),
        accountId: account.id,
        platform: account.platform,
        email: account.email,
        amount,
        date: dateStr,
        nextPayment,
    });
    account.nextPayment = nextPayment;

    saveData().then(() => {
        updateFinanceView();
        renderAccounts();
        showNotification(`✅ Pago registrado: ${label} — $${amount.toFixed(2)}`, "success");
    });
}

document.getElementById("paymentForm").addEventListener("submit", function (e) {
    e.preventDefault();

    const select = document.getElementById("paymentAccount");
    const selectedOption = select.options[select.selectedIndex];
    let accountIds = [];

    if (selectedOption.dataset.subtypeGroup) {
        accountIds = JSON.parse(selectedOption.dataset.subtypeGroup);
    } else {
        accountIds = [parseInt(select.value, 10)];
    }

    const amount = parseFloat(document.getElementById("paymentAmount").value);
    const date = document.getElementById("paymentDate").value;
    const amountPerAccount = amount / accountIds.length;
    const nextPaymentStr = toLocalDateInputValue(calculateExpiryDate(parseLocalDate(date), 1));

    accountIds.forEach((accId, index) => {
        const account = appData.accounts.find((a) => a.id === accId);
        if (!account) return;

        const payment = {
            id: Date.now() + index,
            accountId: accId,
            platform: account.platform,
            email: account.email,
            amount: accountIds.length === 1 ? amount : amountPerAccount,
            date,
            nextPayment: nextPaymentStr,
        };

        appData.payments.push(payment);
        account.nextPayment = nextPaymentStr;
    });

    saveData().then(() => {
        e.target.reset();
        const payDateInput = document.getElementById("paymentDate");
        if (payDateInput) payDateInput.value = toLocalDateInputValue(new Date());
        updateFinanceView();
        renderAccounts();
        showNotification(`✅ Pago registrado para ${accountIds.length} cuenta(s)`, "success");
    });
});

// =========================================================
// Sincronización global y eventos de cierre de modales
// =========================================================

function updateAllViews() {
    updateDashboard();
    renderAccounts();
    renderPlatformFilterButtons();
    renderClients();
    renderInactiveClients();
    updateFinanceView();
    populatePlatformSelect();
    renderCustomPlatformsCatalog();
    renderPromosSection();
}

window.addEventListener("click", function (event) {
    if (event.target.classList.contains("modal")) {
        event.target.classList.remove("active");
    }
});

document.addEventListener("keydown", function (event) {
    if (event.key === "Escape") {
        const activeModals = Array.from(document.querySelectorAll(".modal.active"));
        if (activeModals.length > 0) {
            const nested = activeModals.find((m) => m.classList.contains("modal-nested"));
            (nested || activeModals[activeModals.length - 1]).classList.remove("active");
        }
    }
});
