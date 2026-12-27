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
    "HBO Max": { icon: "🎭", color: "hbo", hasSubtypes: true, subtypes: { "Smart": { profiles: 2 }, "Común": { profiles: 4 } } },
    "YouTube Premium": { icon: "▶️", color: "youtube", hasSubtypes: false, profiles: 5 },
    "Universal+": { icon: "🌍", color: "universal", hasSubtypes: false, profiles: 5 },
    "Crunchyroll": { icon: "🍥", color: "crunchyroll", hasSubtypes: false, profiles: 5 },
    "Apple TV+": { icon: "🍎", color: "appletv", hasSubtypes: false, profiles: 6 },
    "Paramount+": { icon: "⛰️", color: "paramount", hasSubtypes: false, profiles: 6 },
};

// Configuración unificada de plataformas híbridas:
// - baseCommonFixed: perfiles comunes fijos incluidos en el costo base
// - baseWildcards: comodines incluidos en el costo base ($0 extra, movibles entre Común y Smart)
// - extraSmart: miembros extra opcionales (solo Smart, suman extraCost al ocuparse)
const HYBRID_CONFIG = {
    Netflix: {
        commonSubtype: "Móvil/PC",
        smartSubtype: "Smart TV",
        baseCommonFixed: 4,
        baseWildcards: 1,
        extraSmart: 2,
        initialCommonWildcards: 0,
        initialSmartWildcards: 1,
    },
    "Disney+": {
        commonSubtype: "Común",
        smartSubtype: "Smart",
        baseCommonFixed: 5,
        baseWildcards: 2,
        extraSmart: 1,
        initialCommonWildcards: 1,
        initialSmartWildcards: 1,
    },
    "HBO Max": {
        commonSubtype: "Común",
        smartSubtype: "Smart",
        baseCommonFixed: 4,
        baseWildcards: 1,
        extraSmart: 1,
        initialCommonWildcards: 0,
        initialSmartWildcards: 1,
    },
};

const BUILTIN_PLATFORM_NAMES = Object.keys(PLATFORM_CONFIG);

function escapeAttr(str) {
    return String(str || "").replace(/\\/g, "\\\\").replace(/'/g, "\\'").replace(/"/g, "&quot;");
}

function getPlatformConfig(platform) {
    return PLATFORM_CONFIG[platform] || { icon: "📺", color: "custom-platform", hasSubtypes: false, profiles: 5 };
}

function getHybridConfig(platform) {
    return HYBRID_CONFIG[platform] || null;
}

function isSmartSubtype(platform, deviceType) {
    const cfg = getHybridConfig(platform);
    return !!(cfg && cfg.smartSubtype === deviceType);
}

function isCommonSubtype(platform, deviceType) {
    const cfg = getHybridConfig(platform);
    return !!(cfg && cfg.commonSubtype === deviceType);
}

function getWildcardCountFor(platform, deviceType) {
    const cfg = getHybridConfig(platform);
    if (!cfg) return 0;
    if (deviceType === cfg.smartSubtype) return cfg.initialSmartWildcards;
    if (deviceType === cfg.commonSubtype) return cfg.initialCommonWildcards;
    return 0;
}

function getExtraCountFor(platform, deviceType) {
    const cfg = getHybridConfig(platform);
    if (!cfg || deviceType !== cfg.smartSubtype) return 0;
    return cfg.extraSmart;
}

function createInitialProfilesFor(platform, deviceType) {
    const cfg = getHybridConfig(platform);
    if (cfg && deviceType === cfg.smartSubtype) {
        const baseW = cfg.initialSmartWildcards;
        const extras = cfg.extraSmart;
        const total = baseW + extras;
        return Array(total).fill(null).map((_, i) => ({
            number: i + 1,
            occupied: false,
            clientId: null,
            expiryDate: null,
            blocked: false,
            wildcard: i < baseW,
            isExtra: i >= baseW,
        }));
    }
    if (cfg && deviceType === cfg.commonSubtype) {
        const fixed = cfg.baseCommonFixed;
        const baseW = cfg.initialCommonWildcards;
        const total = fixed + baseW;
        return Array(total).fill(null).map((_, i) => ({
            number: i + 1,
            occupied: false,
            clientId: null,
            expiryDate: null,
            blocked: false,
            wildcard: i >= fixed,
            isExtra: false,
        }));
    }
    const maxProfiles = getPlatformConfig(platform).profiles || 5;
    return Array(maxProfiles).fill(null).map((_, i) => ({
        number: i + 1,
        occupied: false,
        clientId: null,
        expiryDate: null,
        blocked: false,
        wildcard: false,
        isExtra: false,
    }));
}

function getPairedHybridAccount(account) {
    if (!account || !platformHasSubtypes(account.platform)) return null;
    const cfg = getHybridConfig(account.platform);
    if (!cfg) return null;
    const otherType = account.deviceType === cfg.smartSubtype ? cfg.commonSubtype : cfg.smartSubtype;
    const baseKey = getAccountBaseEmail(account);
    return (appData.accounts || []).find(
        (a) => a.id !== account.id && a.platform === account.platform && a.deviceType === otherType && getAccountBaseEmail(a) === baseKey
    ) || null;
}

// Solo los Miembros Extra ocupados (profile.isExtra && profile.occupied) suman costo extra.
// El Comodín base (!isExtra) siempre forma parte del costo de la cuenta base ($0 extra), tanto si se usa en Común como en Smart.
function getAccountOccupiedExtras(account) {
    if (!account || !isSmartSubtype(account.platform, account.deviceType)) return 0;
    return (account.profiles || []).filter((p) => p.isExtra && p.occupied).length;
}

function getAccountTotalExtras(account) {
    return (account && account.profiles ? account.profiles : []).filter((p) => p.isExtra).length;
}

function getAccountExtraCostUnit(account) {
    return Number((account && account.extraCost) || 0);
}

function getAccountMonthlyCost(account) {
    if (!account) return 0;
    const base = Number(account.cost || 0);
    const occupiedExtras = getAccountOccupiedExtras(account);
    const extraUnit = getAccountExtraCostUnit(account);
    return base + occupiedExtras * extraUnit;
}

function getSellableProfilesOrdered(account) {
    return (account && account.profiles ? account.profiles : [])
        .filter(isProfileSellable)
        .sort((a, b) => {
            const aExtra = a.isExtra ? 1 : 0;
            const bExtra = b.isExtra ? 1 : 0;
            if (aExtra !== bExtra) return aExtra - bExtra;
            const aWild = a.wildcard ? 1 : 0;
            const bWild = b.wildcard ? 1 : 0;
            if (aWild !== bWild) return aWild - bWild;
            return a.number - b.number;
        });
}

function countSellableByPreference(accounts, slotPreference) {
    const pref = slotPreference || "auto";
    let count = 0;
    (accounts || []).forEach((acc) => {
        (acc.profiles || []).forEach((p) => {
            if (!isProfileSellable(p)) return;
            if (pref === "base" && p.isExtra) return;
            if (pref === "extra" && !p.isExtra) return;
            count++;
        });
    });
    return count;
}

// Elige cupos respetando preferencia:
// - "auto" (default): Comodín/base primero ($0 extra), luego Miembros Extra
// - "base": solo perfiles base / Comodín (!isExtra)
// - "extra": solo Miembros Extra (isExtra)
function pickSellableSlotsAcrossAccounts(accounts, quantity, slotPreference) {
    const picked = [];
    if (!accounts || quantity <= 0) return picked;
    const pref = slotPreference || "auto";

    if (pref !== "extra") {
        for (const acc of accounts) {
            if (picked.length >= quantity) break;
            const baseSlots = getSellableProfilesOrdered(acc).filter((p) => !p.isExtra);
            for (const profile of baseSlots) {
                if (picked.length >= quantity) break;
                picked.push({ account: acc, profile });
            }
        }
    }

    if (pref !== "base") {
        for (const acc of accounts) {
            if (picked.length >= quantity) break;
            const extraSlots = getSellableProfilesOrdered(acc).filter((p) => p.isExtra);
            for (const profile of extraSlots) {
                if (picked.length >= quantity) break;
                picked.push({ account: acc, profile });
            }
        }
    }

    return picked;
}

function estimateExtrasConsumed(accounts, quantity, slotPreference) {
    const slots = pickSellableSlotsAcrossAccounts(accounts, quantity, slotPreference);
    let extraCount = 0;
    let extraCostTotal = 0;
    slots.forEach(({ account, profile }) => {
        if (profile.isExtra) {
            extraCount++;
            extraCostTotal += getAccountExtraCostUnit(account);
        }
    });
    return { extraCount, extraCostTotal };
}

function buildSmartSlotPrefSelectorHtml(accounts, extraClass, onChangeExpr) {
    if (!accounts || accounts.length === 0) return "";
    const first = accounts[0];
    if (!isSmartSubtype(first.platform, first.deviceType)) return "";
    const freeBase = countSellableByPreference(accounts, "base");
    const freeExtra = countSellableByPreference(accounts, "extra");
    if (freeBase === 0 || freeExtra === 0) return "";

    const extraUnit = Math.max(...accounts.map((a) => getAccountExtraCostUnit(a)), 0);
    const extraPriceTag = extraUnit > 0 ? ` • +$${extraUnit.toFixed(0)}/m` : "";
    return `
        <div class="form-group" style="margin-bottom: 12px;">
            <label style="font-size: 12px; color: var(--text-secondary);">🎯 ¿Comodín base o Miembro Extra?</label>
            <select class="${extraClass}" onchange="${onChangeExpr}">
                <option value="auto">Automático (🔀 Comodín base primero — ${freeBase} comodín / ${freeExtra} extra)</option>
                <option value="base">🔀 Comodín base (siempre correo base • $0 extra — ${freeBase} libre${freeBase === 1 ? "" : "s"})</option>
                <option value="extra">➕ Miembro Extra (correo/clave editables${extraPriceTag} — ${freeExtra} libre${freeExtra === 1 ? "" : "s"})</option>
            </select>
        </div>
    `;
}

function formatAvailableBreakdown(accounts) {
    let freeBase = 0;
    let freeExtra = 0;
    let totalExtras = 0;
    (accounts || []).forEach((acc) => {
        (acc.profiles || []).forEach((p) => {
            if (p.isExtra) totalExtras++;
            if (!isProfileSellable(p)) return;
            if (p.isExtra) freeExtra++;
            else freeBase++;
        });
    });
    const totalFree = freeBase + freeExtra;
    if (totalExtras === 0 || freeExtra === 0) {
        return `${totalFree} disponibles`;
    }
    if (freeBase === 0) {
        return `${totalFree} disponibles (solo ➕ extra)`;
    }
    return `${totalFree} disponibles (${freeBase} base + ${freeExtra} ➕ extra)`;
}

function platformHasSubtypes(platform) {
    return !!(PLATFORM_CONFIG[platform] && PLATFORM_CONFIG[platform].hasSubtypes);
}

function getAccountBaseEmailDisplay(account) {
    if (!account) return "";
    return (account.baseEmail || account.email || "").trim();
}

function getAccountBaseEmail(account) {
    return getAccountBaseEmailDisplay(account).toLowerCase();
}

function createBaseOnlyProfilesFor(platform) {
    const cfg = getHybridConfig(platform);
    if (!cfg) return createInitialProfilesFor(platform, "Todos");
    const total = cfg.baseCommonFixed + cfg.baseWildcards;
    return Array(total).fill(null).map((_, i) => ({
        number: i + 1,
        occupied: false,
        clientId: null,
        expiryDate: null,
        blocked: false,
        wildcard: i >= cfg.baseCommonFixed,
        isExtra: false,
    }));
}

function getSavedSmartPricing(platform) {
    const cfg = getHybridConfig(platform);
    if (!cfg) return null;

    const def = getPlatformDefaults(platform, cfg.smartSubtype);
    if (def && def.price != null && !isNaN(Number(def.price))) {
        return {
            price: Number(def.price),
            extraCost: def.extraCost != null && !isNaN(Number(def.extraCost)) ? Number(def.extraCost) : 0,
        };
    }

    const existingSmart = (appData.accounts || []).find(
        (a) => a.platform === platform && a.deviceType === cfg.smartSubtype
    );
    if (existingSmart) {
        return {
            price: Number(existingSmart.pricePerProfile || 0),
            extraCost: Number(existingSmart.extraCost || 0),
        };
    }

    return null;
}

function compareAccountsAlphabetically(platformA, emailA, platformB, emailB) {
    const platCmp = String(platformA || "").localeCompare(String(platformB || ""), "es", { sensitivity: "base" });
    if (platCmp !== 0) return platCmp;
    return String(emailA || "").localeCompare(String(emailB || ""), "es", { sensitivity: "base" });
}

function isAssignmentClientManagedPassword(ass) {
    if (!ass) return false;
    return !!(ass.clientManagesPassword || (ass.credentialOwner === "client_email" && !(ass.password && String(ass.password).trim())));
}

function getBaseCredentialsForAccount(account) {
    if (!account) return { email: "", password: "" };
    if (isSmartSubtype(account.platform, account.deviceType)) {
        const commonAcc = getPairedHybridAccount(account);
        if (commonAcc) {
            return {
                email: (commonAcc.email || account.baseEmail || account.email || "").trim(),
                password: commonAcc.password || account.password || "",
            };
        }
    }
    return {
        email: (account.baseEmail || account.email || "").trim(),
        password: account.password || "",
    };
}

function isAssignmentExtraProfile(client, ass) {
    if (!ass) return false;
    const found = client ? findAssignedProfile(client, ass) : null;
    if (found && found.profile) return !!found.profile.isExtra;
    return !!ass.isExtraProfile;
}

// Solo los perfiles ➕ Miembro Extra pueden cambiar su correo y contraseña; el 🔀 Comodín siempre usa el correo base.
function isAssignmentEditableSmartOrExtra(client, ass) {
    return isAssignmentExtraProfile(client, ass);
}

function getEffectiveProfileCredentials(account, profile) {
    const baseCreds = getBaseCredentialsForAccount(account);
    const baseEmail = baseCreds.email;
    const baseEmailLower = baseEmail.toLowerCase();

    // ÚNICAMENTE los Miembros Extra (profile.isExtra) admiten correo/contraseña distintos de la cuenta base
    if (profile && profile.isExtra && profile.customEmail && profile.customEmail.trim()) {
        const email = profile.customEmail.trim();
        const usesDifferentEmail = email.toLowerCase() !== baseEmailLower;
        const ownerType = usesDifferentEmail ? (profile.customCredOwner || "other_gmail") : "base";
        const rawPass = profile.customPassword !== undefined && profile.customPassword !== null ? String(profile.customPassword) : "";
        const clientManagesPassword = ownerType === "client_email" && (!!profile.clientManagesPassword || !rawPass.trim());
        return {
            email,
            password: clientManagesPassword ? "" : rawPass,
            usesDifferentEmail,
            ownerType,
            clientManagesPassword,
            baseEmail,
        };
    }

    // Comodín y perfiles base: SIEMPRE heredan correo y contraseña de la cuenta base
    return {
        email: baseEmail,
        password: baseCreds.password,
        usesDifferentEmail: false,
        ownerType: "base",
        clientManagesPassword: false,
        baseEmail,
    };
}

function releaseProfileSlot(profile) {
    if (!profile) return;
    profile.occupied = false;
    profile.clientId = null;
    profile.expiryDate = null;
    if (profile.customCredOwner === "client_email") {
        delete profile.customEmail;
        delete profile.customPassword;
        delete profile.customCredOwner;
        delete profile.clientManagesPassword;
    }
}

function buildAssignmentForProfile(account, profile, meta) {
    const creds = getEffectiveProfileCredentials(account, profile);
    return {
        platform: meta.platform,
        deviceType: meta.deviceType,
        accountId: account.id,
        baseAccountEmail: creds.baseEmail,
        accountEmail: creds.email,
        password: creds.password,
        usesDifferentEmail: creds.usesDifferentEmail,
        credentialOwner: creds.ownerType,
        clientManagesPassword: creds.clientManagesPassword,
        isExtraProfile: !!(profile && profile.isExtra),
        profileNumber: profile.number,
        durationMonths: meta.durationMonths,
        durationDays: meta.durationDays,
        startDate: meta.startDate,
        expiryDate: meta.expiryDate,
    };
}

function syncClientAssignmentWithProfile(account, profile) {
    if (!account || !profile || !profile.occupied || !profile.clientId) return;
    const client = (appData.clients || []).find((c) => c.pin === profile.clientId);
    if (!client || !Array.isArray(client.assignments)) return;

    const creds = getEffectiveProfileCredentials(account, profile);
    const ass = client.assignments.find((a) => {
        if (a.platform !== account.platform) return false;
        if (platformHasSubtypes(account.platform) && a.deviceType !== account.deviceType) return false;
        if (a.profileNumber !== profile.number) return false;
        if (a.accountId && a.accountId === account.id) return true;
        const aBase = (a.baseAccountEmail || a.accountEmail || "").trim().toLowerCase();
        return aBase === getAccountBaseEmail(account) || (a.accountEmail || "").trim().toLowerCase() === (account.email || "").trim().toLowerCase();
    });

    if (ass) {
        ass.accountId = account.id;
        ass.baseAccountEmail = creds.baseEmail;
        ass.accountEmail = creds.email;
        ass.password = creds.password;
        ass.usesDifferentEmail = creds.usesDifferentEmail;
        ass.credentialOwner = creds.ownerType;
        ass.clientManagesPassword = creds.clientManagesPassword;
        ass.isExtraProfile = !!profile.isExtra;
    }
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

function getAllPromoPlatformTargets() {
    const targets = [];
    getAllActiveCatalogPlatformNames().forEach((name) => {
        const cfg = getPlatformConfig(name);
        if (platformHasSubtypes(name) && cfg.subtypes) {
            Object.keys(cfg.subtypes).forEach((subtype) => {
                targets.push({
                    key: `${name}::${subtype}`,
                    platform: name,
                    deviceType: subtype,
                    label: `${name} (${subtype})`,
                });
            });
        } else {
            targets.push({
                key: name,
                platform: name,
                deviceType: "",
                label: name,
            });
        }
    });
    return targets;
}

function formatPromoTargetLabel(targetKey) {
    if (!targetKey) return "";
    if (targetKey.includes("::")) {
        const [p, st] = targetKey.split("::");
        return `${p} (${st})`;
    }
    return targetKey;
}

function itemMatchesPromoTarget(item, targetKey) {
    if (!item || !targetKey) return false;
    if (targetKey.includes("::")) {
        const [p, st] = targetKey.split("::");
        return item.platform === p && (item.deviceType || "") === st;
    }
    return item.platform === targetKey;
}

function getPromoMatchModeLabel(mode) {
    if (mode === "all_required") return "🔒 Combo obligatorio";
    if (mode === "exact_only") return "🎯 Combo exclusivo";
    return "✅ Cualquiera";
}

function handlePromoPlatformMatchChange() {
    const mode = document.getElementById("promoPlatformMatchMode").value;
    const hint = document.getElementById("promoPlatformMatchHint");
    if (!hint) return;
    if (mode === "all_required") {
        hint.textContent = "El cliente DEBE contratar todas las opciones tildadas abajo para activar la promo. Si agrega otra app aparte, esa extra no recibe este descuento.";
    } else if (mode === "exact_only") {
        hint.textContent = "El cliente DEBE contratar exactamente las opciones tildadas abajo. Si agrega otra distinta o cambia un perfil (ej. Smart en vez de Común), la promo no aplica.";
    } else {
        hint.textContent = "Aplica a cada app elegida que coincida con las tildadas (si no tildás ninguna, aplica a todo el catálogo).";
    }
}

function isItemEligibleForPromo(item, promo, client, isNewClient) {
    if (!promo || !promo.active) return false;

    // Verificar filtro de plataformas / perfiles (Smart vs Común)
    if (Array.isArray(promo.platforms) && promo.platforms.length > 0) {
        const matchesTarget = promo.platforms.some((targetKey) => itemMatchesPromoTarget(item, targetKey));
        if (!matchesTarget) return false;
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

    const activeSelectedPromos = (appData.promos || []).filter(
        (p) => p.active && (!selectedPromoIds || selectedPromoIds.has(p.id))
    );

    const promoCandidatesByItem = items.map(() => []);

    activeSelectedPromos.forEach((promo) => {
        const matchMode = promo.platformMatchMode || "any";
        const targets = Array.isArray(promo.platforms) ? promo.platforms : [];

        if ((matchMode === "all_required" || matchMode === "exact_only") && targets.length === 0) {
            return;
        }

        if (matchMode === "exact_only") {
            const hasOutsideItem = items.some((item) => !targets.some((t) => itemMatchesPromoTarget(item, t)));
            if (hasOutsideItem) return;
        }

        const eligibleIndices = [];
        const eligiblePlatformSet = new Set();

        items.forEach((item, idx) => {
            if (isItemEligibleForPromo(item, promo, client, isNewClient)) {
                eligibleIndices.push(idx);
                eligiblePlatformSet.add(item.platform);
            }
        });

        if (eligibleIndices.length === 0) return;

        // Validar que TODOS los perfiles/plataformas obligatorios del combo estén presentes y elegibles
        if (matchMode === "all_required" || matchMode === "exact_only") {
            const allTargetsCovered = targets.every((targetKey) =>
                eligibleIndices.some((idx) => itemMatchesPromoTarget(items[idx], targetKey))
            );
            if (!allTargetsCovered) return;
        }

        const eligibleDistinct = eligiblePlatformSet.size;
        if (eligibleDistinct === 0) return;

        const pct = getPromoPercentForCount(promo, eligibleDistinct);
        if (pct <= 0) return;

        const isCombo = matchMode === "all_required" || matchMode === "exact_only";
        const isSpecific = targets.length > 0;

        eligibleIndices.forEach((idx) => {
            promoCandidatesByItem[idx].push({
                source: "custom_promo",
                promoId: promo.id,
                promoName: promo.name,
                percent: pct,
                rate: pct / 100,
                isCombo,
                isSpecific,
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

        // Mayor beneficio gana; en empate prioriza promo de combo/específica sobre promo general
        let best = null;
        candidates.forEach((c) => {
            if (!best) { best = c; return; }
            if (c.rate > best.rate) { best = c; return; }
            if (c.rate === best.rate) {
                if (c.source === "custom_promo" && best.source !== "custom_promo") { best = c; return; }
                if (c.source === "custom_promo" && best.source === "custom_promo") {
                    if (c.isCombo && !best.isCombo) { best = c; return; }
                    if (c.isSpecific && !best.isSpecific && !best.isCombo) { best = c; return; }
                }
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

            const matchMode = promo.platformMatchMode || "any";
            const isCombo = matchMode === "all_required" || matchMode === "exact_only";
            const formattedTargets = Array.isArray(promo.platforms)
                ? promo.platforms.map(formatPromoTargetLabel)
                : [];
            const platformsChip = formattedTargets.length > 0
                ? `${isCombo ? "📦" : "📺"} ${formattedTargets.join(isCombo ? " + " : ", ")}`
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
                    ${isCombo ? `<span class="promo-meta-chip" style="color: #fcd34d; border-color: rgba(245,158,11,0.4);">${getPromoMatchModeLabel(matchMode)}</span>` : ""}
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
    document.getElementById("promoPlatformMatchMode").value = isEdit ? (promo.platformMatchMode || "any") : "any";
    document.getElementById("promoFlatPercent").value = isEdit ? (promo.flatPercent ?? 25) : 25;
    document.getElementById("promoTier1").value = isEdit ? ((promo.tiers || {})[1] ?? 15) : 15;
    document.getElementById("promoTier2").value = isEdit ? ((promo.tiers || {})[2] ?? 15) : 15;
    document.getElementById("promoTier3").value = isEdit ? ((promo.tiers || {})[3] ?? 25) : 25;
    document.getElementById("promoAutoApply").checked = isEdit ? !!promo.autoApply : true;
    document.getElementById("promoActive").checked = isEdit ? !!promo.active : true;

    const delBtn = document.getElementById("promoDeleteBtn");
    if (delBtn) delBtn.style.display = isEdit ? "inline-flex" : "none";

    // Renderizar checkboxes distinguiendo Smart vs Común
    const picker = document.getElementById("promoPlatformsPicker");
    if (picker) {
        const selectedPlatforms = new Set(isEdit && Array.isArray(promo.platforms) ? promo.platforms : []);
        const targets = getAllPromoPlatformTargets();
        picker.innerHTML = targets.map((t) => {
            const isChecked = selectedPlatforms.has(t.key) || selectedPlatforms.has(t.platform);
            return `
                <label class="promo-platform-chip">
                    <input type="checkbox" class="promo-platform-checkbox" value="${escapeAttr(t.key)}" ${isChecked ? "checked" : ""} />
                    <span>${platformIconInline(t.platform, 14)} ${t.label}</span>
                </label>
            `;
        }).join("");
    }

    handlePromoScopeChange();
    handlePromoModeChange();
    handlePromoPlatformMatchChange();
    openModal("promoModal");
}

document.getElementById("promoForm").addEventListener("submit", function (e) {
    e.preventDefault();

    const id = document.getElementById("promoId").value.trim();
    const name = document.getElementById("promoName").value.trim();
    const description = document.getElementById("promoDescription").value.trim();
    const scope = document.getElementById("promoScope").value;
    const discountMode = document.getElementById("promoDiscountMode").value;
    const platformMatchMode = document.getElementById("promoPlatformMatchMode").value || "any";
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

    if ((platformMatchMode === "all_required" || platformMatchMode === "exact_only") && platforms.length === 0) {
        alert("⚠️ Para un combo obligatorio o exclusivo tenés que tildar al menos una plataforma.");
        return;
    }

    const promoObj = {
        id: id || "promo_" + Date.now(),
        name,
        description,
        scope,
        discountMode,
        platformMatchMode,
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
// Espejo Público para Oferta_Streaming (sin credenciales)
// =========================================================

let lastSyncedCatalogJson = "";
let lastSyncedClientsMap = null;

function buildPublicCatalogPayload() {
    const discountSettings = normalizeDiscountSettings(appData.discountSettings);
    const time3mRate = (discountSettings.time3mEnabled && discountSettings.time3mPercent > 0)
        ? discountSettings.time3mPercent / 100
        : 0;

    const platforms = [];
    const activeNames = getAllActiveCatalogPlatformNames();

    activeNames.forEach((name) => {
        const cfg = getPlatformConfig(name);
        const logo = getPlatformLogo(name) || null;
        const colorHex = cfg.customColorHex || null;
        const icon = cfg.icon || "📺";

        if (platformHasSubtypes(name)) {
            Object.keys(cfg.subtypes || {}).forEach((subtype) => {
                const matching = (appData.accounts || []).filter(
                    (a) => a.platform === name && a.deviceType === subtype
                );
                const def = getPlatformDefaults(name, subtype);
                const rawPrice = matching.length > 0
                    ? Number(matching[0].pricePerProfile || 0)
                    : Number((def && def.price) || 0);

                if (rawPrice <= 0) return;

                const available = matching.reduce(
                    (sum, a) => sum + (a.profiles || []).filter(isProfileSellable).length,
                    0
                );

                platforms.push({
                    id: `${name}::${subtype}`.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
                    platform: name,
                    deviceType: subtype,
                    monthlyPrice: rawPrice,
                    quarterlyPrice: Math.round(rawPrice * 3 * (1 - time3mRate)),
                    icon,
                    colorHex,
                    logo,
                    hasAccounts: matching.length > 0,
                    inStock: available > 0,
                });
            });
        } else {
            const matching = (appData.accounts || []).filter((a) => a.platform === name);
            const def = getPlatformDefaults(name, null);
            const rawPrice = matching.length > 0
                ? Number(matching[0].pricePerProfile || 0)
                : Number((def && def.price) || 0);

            if (rawPrice <= 0) return;

            const available = matching.reduce(
                (sum, a) => sum + (a.profiles || []).filter(isProfileSellable).length,
                0
            );

            platforms.push({
                id: name.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
                platform: name,
                deviceType: "",
                monthlyPrice: rawPrice,
                quarterlyPrice: Math.round(rawPrice * 3 * (1 - time3mRate)),
                icon,
                colorHex,
                logo,
                hasAccounts: matching.length > 0,
                inStock: available > 0,
            });
        }
    });

    const promos = (appData.promos || [])
        .filter((p) => p && p.active)
        .map((p) => ({
            id: p.id,
            name: p.name,
            description: p.description || "",
            scope: p.scope,
            discountMode: p.discountMode,
            flatPercent: Number(p.flatPercent || 0),
            tiers: {
                1: Number((p.tiers && p.tiers[1]) || 0),
                2: Number((p.tiers && p.tiers[2]) || 0),
                3: Number((p.tiers && p.tiers[3]) || 0),
            },
            platforms: Array.isArray(p.platforms) ? p.platforms : [],
            platformMatchMode: p.platformMatchMode || "any",
            autoApply: !!p.autoApply,
        }));

    return {
        platforms,
        discountSettings,
        promos,
    };
}

async function syncPublicClients() {
    const nextMap = {};
    (appData.clients || []).forEach((c) => {
        if (!c || !c.pin) return;
        const firstName = (c.firstName || (c.name ? c.name.trim().split(/\s+/)[0] : "") || "Cliente").trim();
        nextMap[String(c.pin)] = {
            firstName,
            platformHistory: getClientPlatformHistory(c).sort(),
            hasCompletedFirstPurchase: c.hasCompletedFirstPurchase !== false,
        };
    });

    if (lastSyncedClientsMap === null) {
        lastSyncedClientsMap = {};
        try {
            const snap = await db.collection("publicClients").get();
            snap.forEach((doc) => {
                lastSyncedClientsMap[doc.id] = doc.data();
            });
        } catch (err) {
            console.warn("⚠️ No se pudo leer publicClients:", err);
        }
    }

    const ops = [];
    Object.entries(nextMap).forEach(([pin, payload]) => {
        if (JSON.stringify(lastSyncedClientsMap[pin]) !== JSON.stringify(payload)) {
            ops.push({ type: "set", pin, payload });
        }
    });
    Object.keys(lastSyncedClientsMap).forEach((pin) => {
        if (!nextMap[pin]) {
            ops.push({ type: "delete", pin });
        }
    });

    if (ops.length === 0) return;

    for (let i = 0; i < ops.length; i += 400) {
        const batch = db.batch();
        ops.slice(i, i + 400).forEach((op) => {
            const ref = db.collection("publicClients").doc(op.pin);
            if (op.type === "set") batch.set(ref, op.payload);
            else batch.delete(ref);
        });
        await batch.commit();
    }

    lastSyncedClientsMap = nextMap;
}

function syncPublicMirror() {
    const payload = buildPublicCatalogPayload();
    const json = JSON.stringify(payload);

    const catalogPromise = json !== lastSyncedCatalogJson
        ? db.collection("publicCatalog").doc("current").set({
            ...payload,
            updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        }).then(() => {
            lastSyncedCatalogJson = json;
        })
        : Promise.resolve();

    return Promise.all([catalogPromise, syncPublicClients()]).catch((err) => {
        console.warn("⚠️ Error sincronizando catálogo público:", err);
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
        syncPublicMirror();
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

function migrateHboMaxToSubtypes() {
    let changed = false;
    const cfg = getHybridConfig("HBO Max");
    if (!cfg) return false;

    const legacyAccounts = (appData.accounts || []).filter(
        (acc) => acc.platform === "HBO Max" && acc.deviceType !== cfg.smartSubtype && acc.deviceType !== cfg.commonSubtype
    );

    legacyAccounts.forEach((acc) => {
        acc.deviceType = cfg.commonSubtype;
        if (!acc.baseEmail) acc.baseEmail = acc.email;
        changed = true;

        (appData.clients || []).forEach((client) => {
            (client.assignments || []).forEach((ass) => {
                if (
                    ass.platform === "HBO Max" &&
                    ass.accountEmail === acc.email &&
                    ass.deviceType !== cfg.smartSubtype &&
                    ass.deviceType !== cfg.commonSubtype
                ) {
                    ass.deviceType = cfg.commonSubtype;
                    if (!ass.baseAccountEmail) ass.baseAccountEmail = acc.email;
                }
            });
        });
    });

    (appData.clients || []).forEach((client) => {
        (client.assignments || []).forEach((ass) => {
            if (ass.platform === "HBO Max" && ass.deviceType !== cfg.smartSubtype && ass.deviceType !== cfg.commonSubtype) {
                ass.deviceType = cfg.commonSubtype;
                changed = true;
            }
        });
    });

    if (appData.platformDefaults && appData.platformDefaults["HBO Max"] && !appData.platformDefaults["HBO Max::Común"]) {
        appData.platformDefaults["HBO Max::Común"] = { ...appData.platformDefaults["HBO Max"] };
        changed = true;
    }

    return changed;
}

function migrateWildcardProfiles() {
    let changed = migrateHboMaxToSubtypes();

    (appData.accounts || []).forEach((account) => {
        if (!account.baseEmail && account.email) {
            account.baseEmail = account.email;
            changed = true;
        }
    });

    // Agrupar cuentas híbridas por (plataforma, baseEmail) para validar comodines a nivel de PAR
    const pairMap = new Map();
    (appData.accounts || []).forEach((account) => {
        const cfg = getHybridConfig(account.platform);
        if (!cfg) return;
        const key = `${account.platform}::${getAccountBaseEmail(account)}`;
        if (!pairMap.has(key)) {
            pairMap.set(key, { platform: account.platform, cfg, commonAcc: null, smartAcc: null });
        }
        const pair = pairMap.get(key);
        if (account.deviceType === cfg.commonSubtype) pair.commonAcc = account;
        else if (account.deviceType === cfg.smartSubtype) pair.smartAcc = account;
    });

    pairMap.forEach(({ platform, cfg, commonAcc, smartAcc }) => {
        if (commonAcc) {
            (commonAcc.profiles || []).forEach((p) => {
                if (p.isExtra) {
                    p.isExtra = false;
                    changed = true;
                }
            });
        }

        if (smartAcc && smartAcc.extraCost === undefined) {
            const def = getPlatformDefaults(platform, cfg.smartSubtype);
            smartAcc.extraCost = def && def.extraCost != null ? Number(def.extraCost) : 0;
            changed = true;
        }

        if (smartAcc) {
            (smartAcc.profiles || []).forEach((p) => {
                if (p.wildcard && p.isExtra) {
                    p.isExtra = false;
                    changed = true;
                }
            });
        }

        const commonWildcards = commonAcc ? commonAcc.profiles.filter((p) => p.wildcard).length : 0;
        const smartWildcards = smartAcc ? smartAcc.profiles.filter((p) => p.wildcard).length : 0;
        let totalWildcards = commonWildcards + smartWildcards;

        if (totalWildcards < cfg.baseWildcards) {
            if (smartAcc && smartWildcards < cfg.initialSmartWildcards && smartAcc.profiles.length > cfg.extraSmart) {
                const room = Math.min(
                    cfg.initialSmartWildcards - smartWildcards,
                    cfg.baseWildcards - totalWildcards,
                    smartAcc.profiles.length - cfg.extraSmart - smartWildcards
                );
                if (room > 0) {
                    const cands = [...smartAcc.profiles.filter((p) => !p.wildcard && !p.isExtra)]
                        .sort((a, b) => (a.occupied === b.occupied ? a.number - b.number : a.occupied ? -1 : 1));
                    cands.slice(0, room).forEach((p) => {
                        p.wildcard = true;
                        p.isExtra = false;
                        totalWildcards++;
                        changed = true;
                    });
                }
            }

            if (commonAcc && totalWildcards < cfg.baseWildcards) {
                const needed = cfg.baseWildcards - totalWildcards;
                const cands = [...commonAcc.profiles.filter((p) => !p.wildcard)]
                    .sort((a, b) => (a.occupied === b.occupied ? b.number - a.number : a.occupied ? 1 : -1));
                cands.slice(0, needed).forEach((p) => {
                    p.wildcard = true;
                    totalWildcards++;
                    changed = true;
                });
            }
        }

        if (smartAcc && cfg.extraSmart > 0) {
            const hasExplicitExtraFlag = smartAcc.profiles.some((p) => p.isExtra !== undefined);
            const currentExtras = smartAcc.profiles.filter((p) => p.isExtra).length;

            if (currentExtras < cfg.extraSmart) {
                if (!hasExplicitExtraFlag) {
                    const freeWildcards = smartAcc.profiles.filter((p) => p.wildcard && !p.occupied);
                    const occupiedNonWildcards = smartAcc.profiles.filter((p) => !p.wildcard && p.occupied);
                    const swapCount = Math.min(freeWildcards.length, occupiedNonWildcards.length);
                    for (let i = 0; i < swapCount; i++) {
                        freeWildcards[i].wildcard = false;
                        occupiedNonWildcards[i].wildcard = true;
                        changed = true;
                    }
                }

                const neededExtras = cfg.extraSmart - currentExtras;
                const extraCandidates = [...smartAcc.profiles.filter((p) => !p.isExtra && !p.wildcard)]
                    .sort((a, b) => (a.occupied === b.occupied ? b.number - a.number : a.occupied ? 1 : -1));

                extraCandidates.slice(0, neededExtras).forEach((p) => {
                    p.isExtra = true;
                    changed = true;
                });
            }

            smartAcc.profiles.forEach((p) => {
                if (p.isExtra === undefined) {
                    p.isExtra = false;
                    changed = true;
                }
            });
        }

        // Garantizar que el Comodín (!isExtra) nunca tenga correo personalizado y siempre use el correo base
        if (smartAcc) {
            if (commonAcc) {
                const baseEmailClean = (commonAcc.email || "").trim();
                if (baseEmailClean && smartAcc.baseEmail !== baseEmailClean) {
                    smartAcc.baseEmail = baseEmailClean;
                    changed = true;
                }
            }
            (smartAcc.profiles || []).forEach((p) => {
                if (!p.isExtra && (p.customEmail || p.customPassword || p.customCredOwner || p.clientManagesPassword)) {
                    delete p.customEmail;
                    delete p.customPassword;
                    delete p.customCredOwner;
                    delete p.clientManagesPassword;
                    changed = true;
                }
                if (p.occupied) {
                    syncClientAssignmentWithProfile(smartAcc, p);
                }
            });
        }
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
            if (migratedPlatforms || migratedWildcards || migratedHistory || seededPromos) {
                saveData();
            } else {
                syncPublicMirror();
            }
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
// Inicialización y Autenticación (Sesión Persistente)
// =========================================================

// =========================================================
// Pantalla de Carga Orbital + Transición de Logo al Header
// =========================================================

let splashActive = false;
let splashStartedAt = 0;
let splashOrbitRaf = null;
let splashOrbitAngle = 0;
let pendingLoginLogoRect = null;
const SPLASH_MIN_DURATION = 1400; // ms mínimos para lucir la órbita sin hacerse pesada

function getSplashCenterRect() {
    const size = window.innerWidth <= 480 ? 96 : 114;
    return {
        left: (window.innerWidth - size) / 2,
        top: (window.innerHeight - size) / 2,
        width: size,
        height: size,
    };
}

function applyOrbRect(orb, rect, transitionStr) {
    orb.style.transition = transitionStr || "none";
    orb.style.left = rect.left + "px";
    orb.style.top = rect.top + "px";
    orb.style.width = rect.width + "px";
    orb.style.height = rect.height + "px";
}

function startOrbitAnimation() {
    if (splashOrbitRaf) cancelAnimationFrame(splashOrbitRaf);

    const nodes = [
        { el: document.getElementById("orbitPhone"), offset: 0 },
        { el: document.getElementById("orbitLaptop"), offset: (Math.PI * 2) / 3 },
        { el: document.getElementById("orbitTv"), offset: (Math.PI * 4) / 3 },
    ];

    const tilt = (-24 * Math.PI) / 180;
    const cosT = Math.cos(tilt);
    const sinT = Math.sin(tilt);
    let lastTime = performance.now();

    function tick(now) {
        const dt = Math.min((now - lastTime) / 1000, 0.05);
        lastTime = now;
        splashOrbitAngle += dt * 1.95; // velocidad de órbita

        const isSmall = window.innerWidth <= 480;
        const rx = isSmall ? 124 : 158;
        const ry = isSmall ? 40 : 50;

        nodes.forEach(({ el, offset }) => {
            if (!el) return;
            const theta = splashOrbitAngle + offset;
            const ex = rx * Math.cos(theta);
            const ey = ry * Math.sin(theta);

            // Rotación diagonal (pasa de atrás hacia adelante y vuelve atrás)
            const x = ex * cosT - ey * sinT;
            const y = ex * sinT + ey * cosT;

            // depth: -1 atrás del planeta, +1 adelante del planeta
            const depth = Math.sin(theta);
            const normDepth = (depth + 1) / 2; // 0 atrás -> 1 adelante
            const scale = 0.62 + normDepth * 0.52;
            const opacity = 0.42 + normDepth * 0.58;
            const blur = depth < 0 ? (-depth * 1.2).toFixed(2) : "0";

            el.style.zIndex = depth >= 0 ? "30" : "10";
            el.style.opacity = opacity.toFixed(3);
            el.style.filter = depth < 0 ? `blur(${blur}px) brightness(0.75)` : "none";
            el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) scale(${scale.toFixed(3)})`;
        });

        if (splashActive) {
            splashOrbitRaf = requestAnimationFrame(tick);
        }
    }

    splashOrbitRaf = requestAnimationFrame(tick);
}

function startManagerSplash(originRect) {
    const loader = document.getElementById("splashLoader");
    const orb = document.getElementById("splashOrb");
    if (!loader || !orb) return;

    splashActive = true;
    splashStartedAt = performance.now();

    loader.classList.remove("docking", "orbiting");
    loader.classList.add("active");
    orb.style.opacity = "1";
    loader.setAttribute("aria-hidden", "false");

    const centerRect = getSplashCenterRect();

    if (originRect && originRect.width > 0) {
        // Viene desde el logo del login: arranca exacto donde estaba y viaja al centro
        applyOrbRect(orb, originRect, "none");
        orb.getBoundingClientRect(); // fuerza reflow para que la transición arranque limpia
        requestAnimationFrame(() => {
            applyOrbRect(orb, centerRect, "all 0.55s cubic-bezier(0.22, 1, 0.36, 1)");
            setTimeout(() => {
                if (splashActive) loader.classList.add("orbiting");
            }, 220);
        });
    } else {
        // Recarga con sesión ya abierta: aparece directamente en el centro orbitando
        applyOrbRect(orb, centerRect, "none");
        requestAnimationFrame(() => {
            if (splashActive) loader.classList.add("orbiting");
        });
    }

    startOrbitAnimation();
}

function finishManagerSplash(email) {
    const loader = document.getElementById("splashLoader");
    const orb = document.getElementById("splashOrb");
    const main = document.getElementById("mainContent");

    if (!loader || !orb || !splashActive) {
        showMainContent(email);
        return;
    }

    const elapsed = performance.now() - splashStartedAt;
    const waitMs = Math.max(0, SPLASH_MIN_DURATION - elapsed);

    setTimeout(() => {
        if (!splashActive) return;

        showMainContent(email);
        if (main) {
            main.classList.add("splash-revealing");
            main.style.opacity = "0";
        }

        const headerLogo = document.querySelector(".header-logo-img");
        const headerFallback = document.querySelector(".header-logo-fallback");
        const targetLogoEl = (headerLogo && headerLogo.offsetWidth > 0) ? headerLogo : headerFallback;

        if (targetLogoEl) targetLogoEl.style.opacity = "0";

        requestAnimationFrame(() => {
            const targetRect = targetLogoEl && targetLogoEl.getBoundingClientRect().width > 0
                ? targetLogoEl.getBoundingClientRect()
                : { left: 24, top: 14, width: 40, height: 40 };

            loader.classList.add("docking");
            applyOrbRect(orb, targetRect, "all 0.65s cubic-bezier(0.22, 1, 0.36, 1)");

            if (main) main.style.opacity = "1";

            // Cuando el logo ya llegó encima del destino:
            setTimeout(() => {
                if (!splashActive) return;

                // 1. Prendemos el logo real del header instantáneamente por debajo
                if (targetLogoEl) targetLogoEl.style.opacity = "1";

                // 2. Disolvemos suave el logo volador que lo estaba tapando
                orb.style.transition = "opacity 0.18s ease";
                orb.style.opacity = "0";

                setTimeout(() => {
                    splashActive = false;
                    if (splashOrbitRaf) {
                        cancelAnimationFrame(splashOrbitRaf);
                        splashOrbitRaf = null;
                    }
                    if (targetLogoEl) targetLogoEl.style.opacity = "";
                    if (main) {
                        main.classList.remove("splash-revealing");
                        main.style.opacity = "";
                    }
                    orb.style.opacity = "";
                    loader.classList.remove("active", "orbiting", "docking");
                    loader.setAttribute("aria-hidden", "true");
                }, 200);
            }, 650);
        });
    }, waitMs);
}

function abortManagerSplash() {
    splashActive = false;
    pendingLoginLogoRect = null;
    if (splashOrbitRaf) {
        cancelAnimationFrame(splashOrbitRaf);
        splashOrbitRaf = null;
    }
    const loader = document.getElementById("splashLoader");
    if (loader) {
        loader.classList.remove("active", "orbiting", "docking");
        loader.setAttribute("aria-hidden", "true");
    }
    const headerLogo = document.querySelector(".header-logo-img");
    if (headerLogo) headerLogo.style.opacity = "";
}

// =========================================================
// Inicialización y Autenticación (Sesión Persistente)
// =========================================================

let currentAuthUid = null;

document.addEventListener("DOMContentLoaded", () => {
    generateMonthSelector();

    // Si ya hay sesión guardada, arranca la pantalla de carga en vez del dashboard vacío en $0
    if (localStorage.getItem("freshRiffAuth") === "true") {
        document.getElementById("loginScreen").style.display = "none";
        document.getElementById("mainContent").style.display = "none";
        startManagerSplash(null);
    } else {
        showLoginScreen();
    }

    // Persistencia LOCAL: se mantiene abierta al refrescar o reabrir hasta tocar Cerrar Sesión
    firebase.auth().setPersistence(firebase.auth.Auth.Persistence.LOCAL).catch((err) => {
        console.warn("Persistencia Auth:", err);
    });

    firebase.auth().onAuthStateChanged((user) => {
        if (user) {
            const email = user.email || localStorage.getItem("freshRiffUser") || "";
            localStorage.setItem("freshRiffAuth", "true");
            localStorage.setItem("freshRiffUser", email);

            if (currentAuthUid !== user.uid) {
                currentAuthUid = user.uid;
                if (unsubscribe) {
                    unsubscribe();
                    unsubscribe = null;
                }

                // Si vino desde el login, capturar origen y ocultar login para iniciar la órbita
                if (!splashActive) {
                    const originRect = pendingLoginLogoRect;
                    pendingLoginLogoRect = null;
                    document.getElementById("loginScreen").style.display = "none";
                    startManagerSplash(originRect);
                }

                loadData().then(() => {
                    setupRealtimeListener();
                }).finally(() => {
                    finishManagerSplash(email);
                });
            }
        } else {
            currentAuthUid = null;
            if (unsubscribe) {
                unsubscribe();
                unsubscribe = null;
            }
            abortManagerSplash();
            localStorage.removeItem("freshRiffAuth");
            localStorage.removeItem("freshRiffUser");
            sessionStorage.removeItem("freshRiffAuth");
            sessionStorage.removeItem("freshRiffUser");
            showLoginScreen();
        }
    });
});

function handleLogin(event) {
    event.preventDefault();
    const email = document.getElementById("loginEmail").value.trim();
    const password = document.getElementById("loginPassword").value;
    const errorDiv = document.getElementById("loginError");
    const submitBtn = event.target.querySelector('button[type="submit"]');

    // Capturar posición exacta del logo redondo del login antes de que Firebase oculte la pantalla
    const loginLogoWrap = document.querySelector(".login-logo-wrap");
    pendingLoginLogoRect = loginLogoWrap ? loginLogoWrap.getBoundingClientRect() : null;

    if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.innerHTML = '<span>⏳</span> Verificando...';
    }

    firebase.auth().setPersistence(firebase.auth.Auth.Persistence.LOCAL)
        .catch(() => {})
        .then(() => firebase.auth().signInWithEmailAndPassword(email, password))
        .then(() => {
            errorDiv.classList.remove("show");
            localStorage.setItem("freshRiffAuth", "true");
            localStorage.setItem("freshRiffUser", email);
            if (submitBtn) {
                submitBtn.disabled = false;
                submitBtn.innerHTML = '<span>🔓</span> Ingresar al Sistema';
            }
        })
        .catch(() => {
            pendingLoginLogoRect = null;
            if (submitBtn) {
                submitBtn.disabled = false;
                submitBtn.innerHTML = '<span>🔓</span> Ingresar al Sistema';
            }
            errorDiv.classList.add("show");
            document.getElementById("loginPassword").value = "";
            document.getElementById("loginPassword").focus();
        });
}

function showLoginScreen() {
    document.documentElement.classList.remove("pre-splash");
    document.getElementById("loginScreen").style.display = "flex";
    document.getElementById("mainContent").classList.remove("authenticated");
    document.getElementById("mainContent").style.display = "none";
}

function showMainContent(emailOverride) {
    document.getElementById("loginScreen").style.display = "none";
    document.getElementById("mainContent").style.display = "block";
    document.getElementById("mainContent").classList.add("authenticated");
    const userEmail = emailOverride || localStorage.getItem("freshRiffUser") || sessionStorage.getItem("freshRiffUser");
    if (userEmail) {
        document.getElementById("userEmailDisplay").textContent = userEmail;
    }
    const todayStr = toLocalDateInputValue(new Date());
    const clientPayInput = document.getElementById("clientPaymentDate");
    const payDateInput = document.getElementById("paymentDate");
    if (clientPayInput && !clientPayInput.value) clientPayInput.value = todayStr;
    if (payDateInput && !payDateInput.value) payDateInput.value = todayStr;
}

function logout() {
    if (confirm("¿Cerrar sesión?")) {
        if (unsubscribe) {
            unsubscribe();
            unsubscribe = null;
        }
        currentAuthUid = null;
        localStorage.removeItem("freshRiffAuth");
        localStorage.removeItem("freshRiffUser");
        sessionStorage.removeItem("freshRiffAuth");
        sessionStorage.removeItem("freshRiffUser");
        firebase.auth().signOut().finally(() => {
            location.reload();
        });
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
    return appData.accounts.reduce((sum, acc) => sum + getAccountMonthlyCost(acc), 0);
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
    document.querySelectorAll(".section").forEach((s) => s.classList.remove("active", "tab-animated"));
    document.querySelectorAll(".nav-tab").forEach((t) => t.classList.remove("active"));

    const targetSection = document.getElementById(sectionId);
    if (targetSection) targetSection.classList.add("active", "tab-animated");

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
    const slotsHint = document.getElementById("hybridSlotsHint");
    const singlePriceGroup = document.getElementById("singlePriceGroup");
    const dualPriceGroup = document.getElementById("hybridDualPriceGroup");
    const extraCostGroup = document.getElementById("extraCostGroup");
    const accPrice = document.getElementById("accPrice");
    const accPriceCommon = document.getElementById("accPriceCommon");
    const accPriceSmart = document.getElementById("accPriceSmart");
    const accCostLabel = document.getElementById("accCostLabel");
    const accCostHint = document.getElementById("accCostHint");

    if (deviceContainer) deviceContainer.style.display = "none";
    if (slotsHint) slotsHint.style.display = "none";
    if (singlePriceGroup) singlePriceGroup.style.display = "block";
    if (dualPriceGroup) dualPriceGroup.style.display = "none";
    if (extraCostGroup) extraCostGroup.style.display = "none";
    if (deviceSelect) {
        deviceSelect.required = false;
        deviceSelect.value = "";
    }
    if (accPrice) accPrice.required = true;
    if (accPriceCommon) accPriceCommon.required = false;
    if (accPriceSmart) accPriceSmart.required = false;
    if (accCostLabel) accCostLabel.textContent = "Costo Mensual Total";
    if (accCostHint) accCostHint.textContent = "Lo que pagas TÚ mensualmente";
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

function getFallbackPriceAndCost(platform, deviceType) {
    const defaults = getPlatformDefaults(platform, deviceType);
    const matching = appData.accounts.filter((a) =>
        a.platform === platform && (!platformHasSubtypes(platform) || a.deviceType === deviceType)
    );
    const sample = matching[0] || null;
    return {
        price: defaults && defaults.price != null ? defaults.price : (sample ? sample.pricePerProfile : ""),
        cost: defaults && defaults.cost != null ? defaults.cost : (sample ? sample.cost : ""),
        extraCost: defaults && defaults.extraCost != null ? defaults.extraCost : (sample && sample.extraCost != null ? sample.extraCost : 0),
    };
}

function prefillAccountDefaults(platform, deviceType) {
    const priceInput = document.getElementById("accPrice");
    const costInput = document.getElementById("accCost");
    const extraCostInput = document.getElementById("accExtraCost");
    const priceCommonInput = document.getElementById("accPriceCommon");
    const priceSmartInput = document.getElementById("accPriceSmart");
    const cfg = getHybridConfig(platform);

    if (cfg && deviceType === "BASE") {
        const commonDef = getFallbackPriceAndCost(platform, cfg.commonSubtype);
        if (priceInput) priceInput.value = commonDef.price !== "" ? commonDef.price : "";
        if (costInput) costInput.value = commonDef.cost !== "" ? commonDef.cost : "";
        return;
    }

    if (cfg && deviceType === "BOTH") {
        const commonDef = getFallbackPriceAndCost(platform, cfg.commonSubtype);
        const smartDef = getFallbackPriceAndCost(platform, cfg.smartSubtype);
        if (priceCommonInput) priceCommonInput.value = commonDef.price !== "" ? commonDef.price : "";
        if (priceSmartInput) priceSmartInput.value = smartDef.price !== "" ? smartDef.price : "";
        if (costInput) costInput.value = commonDef.cost !== "" ? commonDef.cost : (smartDef.cost !== "" ? smartDef.cost : "");
        if (extraCostInput) extraCostInput.value = smartDef.extraCost !== "" ? smartDef.extraCost : 0;
        return;
    }

    const def = getFallbackPriceAndCost(platform, deviceType);
    if (priceInput) priceInput.value = def.price !== "" ? def.price : "";
    if (costInput) {
        if (cfg && isSmartSubtype(platform, deviceType) && def.cost === "") {
            costInput.value = 0;
        } else {
            costInput.value = def.cost !== "" ? def.cost : "";
        }
    }
    if (extraCostInput && isSmartSubtype(platform, deviceType)) {
        extraCostInput.value = def.extraCost !== "" ? def.extraCost : 0;
    }
}

function handlePlatformChange() {
    const platform = document.getElementById("accPlatform").value;
    const deviceContainer = document.getElementById("deviceTypeContainer");
    const deviceSelect = document.getElementById("accDeviceType");
    const deviceLabel = document.getElementById("deviceTypeLabel");
    const cfg = getHybridConfig(platform);

    if (platformHasSubtypes(platform) && cfg) {
        if (deviceContainer) deviceContainer.style.display = "block";
        if (deviceLabel) deviceLabel.textContent = `Modalidad de ${platform}`;
        if (deviceSelect) {
            deviceSelect.required = true;
            const totalBase = cfg.baseCommonFixed + cfg.baseWildcards;
            const maxTotal = totalBase + cfg.extraSmart;
            const subtypesHtml = Object.entries(PLATFORM_CONFIG[platform].subtypes)
                .map(([name, info]) => `<option value="${name}">Solo ${name} (${info.profiles} perfiles)</option>`)
                .join("");
            deviceSelect.innerHTML = `
                <option value="BASE">✨ Cuenta Base (${totalBase} ${cfg.commonSubtype}, con ${cfg.baseWildcards} 🔀 comodín — Smart se crea sola al moverlo)</option>
                <option value="BOTH">⚡ Cuenta Completa (${cfg.commonSubtype} + ${cfg.smartSubtype} — ${totalBase} base + ${cfg.extraSmart} extra = ${maxTotal})</option>
                ${subtypesHtml}
            `;
            deviceSelect.value = "BASE";
        }
        validateDeviceType();
    } else {
        if (deviceContainer) deviceContainer.style.display = "none";
        if (deviceSelect) {
            deviceSelect.required = false;
            deviceSelect.value = "";
        }
        const slotsHint = document.getElementById("hybridSlotsHint");
        const singlePriceGroup = document.getElementById("singlePriceGroup");
        const dualPriceGroup = document.getElementById("hybridDualPriceGroup");
        const extraCostGroup = document.getElementById("extraCostGroup");
        const accPrice = document.getElementById("accPrice");
        const accPriceCommon = document.getElementById("accPriceCommon");
        const accPriceSmart = document.getElementById("accPriceSmart");
        const accCostLabel = document.getElementById("accCostLabel");
        const accCostHint = document.getElementById("accCostHint");

        if (slotsHint) slotsHint.style.display = "none";
        if (singlePriceGroup) singlePriceGroup.style.display = "block";
        if (dualPriceGroup) dualPriceGroup.style.display = "none";
        if (extraCostGroup) extraCostGroup.style.display = "none";
        if (accPrice) accPrice.required = true;
        if (accPriceCommon) accPriceCommon.required = false;
        if (accPriceSmart) accPriceSmart.required = false;
        if (accCostLabel) accCostLabel.textContent = "Costo Mensual Total";
        if (accCostHint) accCostHint.textContent = "Lo que pagas TÚ mensualmente";

        if (platform) prefillAccountDefaults(platform, null);
    }
}

function validateDeviceType() {
    const platform = document.getElementById("accPlatform").value;
    const deviceType = document.getElementById("accDeviceType").value;
    const container = document.getElementById("deviceTypeContainer");
    const cfg = getHybridConfig(platform);

    const slotsHint = document.getElementById("hybridSlotsHint");
    const singlePriceGroup = document.getElementById("singlePriceGroup");
    const dualPriceGroup = document.getElementById("hybridDualPriceGroup");
    const extraCostGroup = document.getElementById("extraCostGroup");
    const accPrice = document.getElementById("accPrice");
    const accPriceCommon = document.getElementById("accPriceCommon");
    const accPriceSmart = document.getElementById("accPriceSmart");
    const accPriceCommonLabel = document.getElementById("accPriceCommonLabel");
    const accPriceSmartLabel = document.getElementById("accPriceSmartLabel");
    const accCostLabel = document.getElementById("accCostLabel");
    const accCostHint = document.getElementById("accCostHint");

    if (deviceType && container) {
        container.style.borderColor = "rgba(244, 63, 94, 0.55)";
    }

    if (cfg && deviceType === "BASE") {
        if (singlePriceGroup) singlePriceGroup.style.display = "block";
        if (dualPriceGroup) dualPriceGroup.style.display = "none";
        if (extraCostGroup) extraCostGroup.style.display = "none";
        if (accPrice) accPrice.required = true;
        if (accPriceCommon) accPriceCommon.required = false;
        if (accPriceSmart) accPriceSmart.required = false;
        if (accCostLabel) accCostLabel.textContent = "Costo Mensual Base ($)";
        if (accCostHint) accCostHint.textContent = "Lo que pagas TÚ mensualmente por la cuenta base.";
        if (slotsHint) {
            slotsHint.style.display = "block";
            slotsHint.innerHTML = `Se crean <strong>${cfg.baseCommonFixed + cfg.baseWildcards} perfiles ${cfg.commonSubtype}</strong> (incluyendo <strong>${cfg.baseWildcards} 🔀 comodín${cfg.baseWildcards > 1 ? "es" : ""}</strong>). Cuando toques 🔀 para pasar un comodín a ${cfg.smartSubtype}, la sección ${cfg.smartSubtype} (con sus ${cfg.extraSmart} ➕ Extra) se crea sola.`;
        }
    } else if (cfg && deviceType === "BOTH") {
        if (singlePriceGroup) singlePriceGroup.style.display = "none";
        if (dualPriceGroup) dualPriceGroup.style.display = "grid";
        if (extraCostGroup) extraCostGroup.style.display = "block";
        if (accPrice) accPrice.required = false;
        if (accPriceCommon) accPriceCommon.required = true;
        if (accPriceSmart) accPriceSmart.required = true;
        if (accPriceCommonLabel) accPriceCommonLabel.textContent = `Precio ${cfg.commonSubtype} ($)`;
        if (accPriceSmartLabel) accPriceSmartLabel.textContent = `Precio ${cfg.smartSubtype} ($)`;
        if (accCostLabel) accCostLabel.textContent = "Costo Mensual Base ($)";
        if (accCostHint) accCostHint.textContent = "Lo que cuesta la cuenta base (sin extras). Se guarda en " + cfg.commonSubtype + " y $0 en " + cfg.smartSubtype + ".";
        if (slotsHint) {
            slotsHint.style.display = "block";
            slotsHint.innerHTML = `<strong>Estructura de ${platform}:</strong> ${cfg.baseCommonFixed} ${cfg.commonSubtype} fijos + ${cfg.baseWildcards} 🔀 comodín${cfg.baseWildcards > 1 ? "es" : ""} ($0 extra, movible${cfg.baseWildcards > 1 ? "s" : ""}) + ${cfg.extraSmart} ➕ Miembro${cfg.extraSmart > 1 ? "s" : ""} Extra (solo ${cfg.smartSubtype}).`;
        }
    } else if (cfg && deviceType) {
        const isSmart = isSmartSubtype(platform, deviceType);
        if (singlePriceGroup) singlePriceGroup.style.display = "block";
        if (dualPriceGroup) dualPriceGroup.style.display = "none";
        if (extraCostGroup) extraCostGroup.style.display = isSmart ? "block" : "none";
        if (accPrice) accPrice.required = true;
        if (accPriceCommon) accPriceCommon.required = false;
        if (accPriceSmart) accPriceSmart.required = false;
        if (accCostLabel) accCostLabel.textContent = isSmart ? "Costo Base en Smart ($)" : "Costo Mensual Base ($)";
        if (accCostHint) accCostHint.textContent = isSmart
            ? "Dejá 0 si el costo base ya está cargado en la mitad " + cfg.commonSubtype + "."
            : "Lo que pagas TÚ mensualmente por la cuenta base.";
        if (slotsHint) {
            slotsHint.style.display = "block";
            slotsHint.innerHTML = isSmart
                ? `Se crearán <strong>${cfg.initialSmartWildcards} 🔀 comodín base</strong> + <strong>${cfg.extraSmart} ➕ Miembro${cfg.extraSmart > 1 ? "s" : ""} Extra</strong>.`
                : `Se crearán <strong>${cfg.baseCommonFixed} perfiles fijos</strong>${cfg.initialCommonWildcards > 0 ? ` + <strong>${cfg.initialCommonWildcards} 🔀 comodín base</strong>` : ""}.`;
        }
    }

    if (deviceType) {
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
            extraCostVal: defaults && defaults.extraCost != null ? Number(defaults.extraCost).toFixed(2) : "",
            extraCostPlaceholder: "0.00",
            extraCostMixed: false,
        };
    }

    const prices = accounts.map((a) => Number(a.pricePerProfile || 0));
    const costs = accounts.map((a) => Number(a.cost || 0));
    const extraCosts = accounts.map((a) => Number(a.extraCost || 0));
    const uniquePrices = [...new Set(prices.map((v) => v.toFixed(2)))];
    const uniqueCosts = [...new Set(costs.map((v) => v.toFixed(2)))];
    const uniqueExtras = [...new Set(extraCosts.map((v) => v.toFixed(2)))];

    const priceMixed = uniquePrices.length > 1;
    const costMixed = uniqueCosts.length > 1;
    const extraCostMixed = uniqueExtras.length > 1;

    return {
        count: accounts.length,
        priceVal: priceMixed ? "" : uniquePrices[0],
        pricePlaceholder: priceMixed ? `Varios ($${Math.min(...prices).toFixed(0)}–$${Math.max(...prices).toFixed(0)})` : "0.00",
        priceMixed,
        costVal: costMixed ? "" : uniqueCosts[0],
        costPlaceholder: costMixed ? `Varios ($${Math.min(...costs).toFixed(0)}–$${Math.max(...costs).toFixed(0)})` : "0.00",
        costMixed,
        extraCostVal: extraCostMixed ? "" : uniqueExtras[0],
        extraCostPlaceholder: extraCostMixed ? `Varios ($${Math.min(...extraCosts).toFixed(0)}–$${Math.max(...extraCosts).toFixed(0)})` : "0.00",
        extraCostMixed,
    };
}

function buildGlobalPricingRowHtml(platformName, subtype, accounts) {
    const stats = analyzeAccountPricing(accounts, platformName, subtype);
    const safePlatform = escapeAttr(platformName);
    const safeSubtype = escapeAttr(subtype || "");
    const cfg = getHybridConfig(platformName);
    const isSmart = isSmartSubtype(platformName, subtype);
    const isCommon = isCommonSubtype(platformName, subtype);
    const btnLabel = stats.count > 0
        ? `💾 Aplicar a ${stats.count} cuenta${stats.count === 1 ? "" : "s"}`
        : "💾 Guardar por defecto";

    const legacySmartBaseDupes = isSmart
        ? (accounts || []).filter((a) => Number(a.cost || 0) > 0 && !!getPairedHybridAccount(a)).length
        : 0;

    let helperNoteHtml = "";
    if (isSmart && cfg) {
        const smartBaseText = cfg.baseWildcards > 1
            ? `Hasta ${cfg.baseWildcards} Smart base incluidos en ${cfg.commonSubtype} ($0 extra)`
            : `1 Smart base incluido en ${cfg.commonSubtype} ($0 extra)`;
        helperNoteHtml = `
            <div style="font-size: 11px; color: var(--text-muted); margin-bottom: 10px; line-height: 1.4;">
                💡 ${smartBaseText}. El costo de ➕ Miembro Extra se suma aparte solo al ocuparlo.
                ${legacySmartBaseDupes > 0 ? `<br><span style="color: #fcd34d;">⚠️ ${legacySmartBaseDupes} cuenta(s) Smart tienen costo base duplicado: al aplicar pasa a $0.</span>` : ""}
            </div>
        `;
    } else if (isCommon && cfg) {
        const totalBase = cfg.baseCommonFixed + cfg.baseWildcards;
        helperNoteHtml = `
            <div style="font-size: 11px; color: var(--text-muted); margin-bottom: 10px; line-height: 1.4;">
                💡 Costo único de la cuenta base (${totalBase} perfiles: ${cfg.baseCommonFixed} ${cfg.commonSubtype} + ${cfg.baseWildcards} ${cfg.smartSubtype} base).
            </div>
        `;
    }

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
                    ${stats.priceMixed ? `<span class="mixed-hint">⚠️ Distintos</span>` : ""}
                </div>
                ${isSmart ? `
                <div>
                    <label>➕ Costo Miembro Extra ($)</label>
                    <input type="number" step="0.01" class="global-extracost-input" value="${stats.extraCostVal}" placeholder="${stats.extraCostPlaceholder}" style="border-color: rgba(192, 132, 252, 0.45);" />
                    ${stats.extraCostMixed ? `<span class="mixed-hint">⚠️ Distintos</span>` : ""}
                </div>
                ` : `
                <div>
                    <label>${isCommon ? "Costo Cuenta Base ($)" : "Costo Mensual ($)"}</label>
                    <input type="number" step="0.01" class="global-cost-input" value="${stats.costVal}" placeholder="${stats.costPlaceholder}" style="border-color: rgba(244, 63, 94, 0.35);" />
                    ${stats.costMixed ? `<span class="mixed-hint">⚠️ Distintos</span>` : ""}
                </div>
                `}
            </div>
            ${helperNoteHtml}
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

    const isSmart = isSmartSubtype(platformName, subtype);
    const priceStr = row.querySelector(".global-price-input").value.trim();
    const costInput = row.querySelector(".global-cost-input");
    const costStr = costInput ? costInput.value.trim() : "";
    const extraInput = row.querySelector(".global-extracost-input");
    const extraStr = extraInput ? extraInput.value.trim() : "";

    if (priceStr === "" && costStr === "" && extraStr === "") {
        alert("⚠️ Ingresá al menos un valor para aplicar.");
        return;
    }

    const newPrice = priceStr !== "" ? parseFloat(priceStr) : null;
    const newCost = costStr !== "" ? parseFloat(costStr) : null;
    const newExtraCost = extraStr !== "" ? parseFloat(extraStr) : null;

    if (
        (newPrice !== null && (isNaN(newPrice) || newPrice < 0)) ||
        (newCost !== null && (isNaN(newCost) || newCost < 0)) ||
        (newExtraCost !== null && (isNaN(newExtraCost) || newExtraCost < 0))
    ) {
        alert("⚠️ Ingresá valores numéricos válidos.");
        return;
    }

    const matchingAccounts = appData.accounts.filter((a) =>
        a.platform === platformName && (!platformHasSubtypes(platformName) || a.deviceType === subtype)
    );

    const label = subtype ? `${platformName} (${subtype})` : platformName;
    const pairedSmartWithLegacyCost = isSmart
        ? matchingAccounts.filter((acc) => Number(acc.cost || 0) > 0 && !!getPairedHybridAccount(acc))
        : [];

    if (matchingAccounts.length > 0) {
        const changes = [];
        if (newPrice !== null) changes.push(`• Precio por perfil → $${newPrice.toFixed(2)}`);
        else changes.push("• Precio por perfil → sin cambios");
        if (costInput) {
            if (newCost !== null) changes.push(`• Costo base → $${newCost.toFixed(2)}`);
            else changes.push("• Costo base → sin cambios");
        }
        if (extraInput) {
            if (newExtraCost !== null) changes.push(`• Costo Miembro Extra (aparte) → $${newExtraCost.toFixed(2)}`);
            else changes.push("• Costo Miembro Extra → sin cambios");
        }
        if (pairedSmartWithLegacyCost.length > 0) {
            changes.push(`• Costo base duplicado en ${pairedSmartWithLegacyCost.length} Smart → $0 (ya incluido en Común)`);
        }

        if (!confirm(`💲 Actualizar de forma global en ${label}:\n\n${changes.join("\n")}\n\nSe aplicará a las ${matchingAccounts.length} cuenta(s) existentes y como valor por defecto para nuevas.\n\n¿Confirmar?`)) {
            return;
        }

        matchingAccounts.forEach((acc) => {
            if (newPrice !== null) acc.pricePerProfile = newPrice;
            if (newCost !== null) acc.cost = newCost;
            if (newExtraCost !== null) acc.extraCost = newExtraCost;
            if (isSmart && getPairedHybridAccount(acc)) {
                acc.cost = 0;
            }
        });
    }

    if (!appData.platformDefaults) appData.platformDefaults = {};
    const key = getPlatformDefaultKey(platformName, subtype || null);
    const prev = appData.platformDefaults[key] || {};
    appData.platformDefaults[key] = {
        price: newPrice !== null ? newPrice : (prev.price != null ? prev.price : null),
        cost: isSmart ? 0 : (newCost !== null ? newCost : (prev.cost != null ? prev.cost : null)),
        extraCost: newExtraCost !== null ? newExtraCost : (prev.extraCost != null ? prev.extraCost : null),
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

        const hybridCfg = getHybridConfig(name);
        const profilesSubtitle = hybridCfg
            ? `${hybridCfg.baseCommonFixed + hybridCfg.baseWildcards} base (${hybridCfg.baseWildcards} 🔀) + ${hybridCfg.extraSmart} ➕ extra`
            : platformHasSubtypes(name)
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
                pr.platforms = pr.platforms.map((p) => {
                    if (p === oldName) return newName;
                    if (p.startsWith(oldName + "::")) return newName + p.slice(oldName.length);
                    return p;
                });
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
    const email = document.getElementById("accEmail").value.trim();
    const password = document.getElementById("accPassword").value;
    const baseCost = parseFloat(document.getElementById("accCost").value) || 0;
    const nextPayment = document.getElementById("accNextPayment").value;
    const extraCost = parseFloat(document.getElementById("accExtraCost").value) || 0;
    const cfg = getHybridConfig(platform);

    if (platformHasSubtypes(platform) && cfg) {
        const deviceType = document.getElementById("accDeviceType").value;
        if (!deviceType) {
            alert(`⚠️ Debes seleccionar el tipo/categoría para ${platform}`);
            return;
        }

        if (deviceType === "BASE") {
            const profiles = createBaseOnlyProfilesFor(platform);
            appData.accounts.push({
                id: Date.now(),
                platform,
                deviceType: cfg.commonSubtype,
                baseEmail: email,
                email,
                password,
                maxProfiles: profiles.length,
                cost: baseCost,
                pricePerProfile: parseFloat(document.getElementById("accPrice").value),
                nextPayment,
                profiles,
            });

            saveData().then(() => {
                closeModal("accountModal");
                updateAllViews();
                showNotification(`✅ Cuenta base de ${platform} registrada (${profiles.length} perfiles, ${cfg.baseWildcards} 🔀 comodín)`, "success");
            });
            return;
        }

        if (deviceType === "BOTH") {
            const priceCommon = parseFloat(document.getElementById("accPriceCommon").value);
            const priceSmart = parseFloat(document.getElementById("accPriceSmart").value);
            if (isNaN(priceCommon) || isNaN(priceSmart)) {
                alert("⚠️ Ingresá los precios de venta para ambas categorías.");
                return;
            }

            const nowId = Date.now();
            const commonProfiles = createInitialProfilesFor(platform, cfg.commonSubtype);
            const smartProfiles = createInitialProfilesFor(platform, cfg.smartSubtype);

            appData.accounts.push({
                id: nowId,
                platform,
                deviceType: cfg.commonSubtype,
                baseEmail: email,
                email,
                password,
                maxProfiles: commonProfiles.length,
                cost: baseCost,
                pricePerProfile: priceCommon,
                nextPayment,
                profiles: commonProfiles,
            });

            appData.accounts.push({
                id: nowId + 1,
                platform,
                deviceType: cfg.smartSubtype,
                baseEmail: email,
                email,
                password,
                maxProfiles: smartProfiles.length,
                cost: 0,
                extraCost,
                pricePerProfile: priceSmart,
                nextPayment,
                profiles: smartProfiles,
            });

            saveData().then(() => {
                closeModal("accountModal");
                updateAllViews();
                showNotification(`✅ Cuenta completa de ${platform} (${cfg.commonSubtype} + ${cfg.smartSubtype}) registrada`, "success");
            });
            return;
        }

        const profiles = createInitialProfilesFor(platform, deviceType);
        const newAcc = {
            id: Date.now(),
            platform,
            deviceType,
            baseEmail: email,
            email,
            password,
            maxProfiles: profiles.length,
            cost: baseCost,
            pricePerProfile: parseFloat(document.getElementById("accPrice").value),
            nextPayment,
            profiles,
        };
        if (isSmartSubtype(platform, deviceType)) {
            newAcc.extraCost = extraCost;
        }

        appData.accounts.push(newAcc);
        saveData().then(() => {
            closeModal("accountModal");
            updateAllViews();
            showNotification(`✅ Cuenta de ${platform} (${deviceType}) registrada exitosamente`, "success");
        });
        return;
    }

    const profiles = createInitialProfilesFor(platform, "Todos");
    const newAccount = {
        id: Date.now(),
        platform,
        deviceType: "Todos",
        email,
        password,
        maxProfiles: profiles.length,
        cost: baseCost,
        pricePerProfile: parseFloat(document.getElementById("accPrice").value),
        nextPayment,
        profiles,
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
    const extraGroup = document.getElementById("editExtraCostGroup");
    const extraInput = document.getElementById("editAccExtraCost");
    const costLabel = document.getElementById("editAccCostLabel");

    if (platformHasSubtypes(account.platform)) {
        if (deviceGroup) deviceGroup.style.display = "block";
        document.getElementById("editAccDeviceType").value = account.deviceType;
    } else {
        if (deviceGroup) deviceGroup.style.display = "none";
    }

    const baseBanner = document.getElementById("editBaseEmailBanner");
    const baseDisplay = document.getElementById("editBaseEmailDisplay");
    const emailLabel = document.getElementById("editAccEmailLabel");
    const pricingGrid = document.getElementById("editAccPricingGrid");
    const costGroup = document.getElementById("editAccCostGroup");
    const costInput = document.getElementById("editAccCost");
    const legacyHint = document.getElementById("editAccLegacyCostHint");
    const smartIncludedNote = document.getElementById("editSmartCostIncludedNote");

    const emailInputEl = document.getElementById("editAccEmail");
    const passInputEl = document.getElementById("editAccPassword");
    if (emailInputEl) {
        emailInputEl.readOnly = false;
        emailInputEl.classList.remove("input-readonly");
    }
    if (passInputEl) {
        passInputEl.readOnly = false;
        passInputEl.classList.remove("input-readonly");
    }

    if (isSmartSubtype(account.platform, account.deviceType)) {
        const pairedCommon = getPairedHybridAccount(account);
        const hasLegacyCost = Number(account.cost || 0) > 0;
        const cfg = getHybridConfig(account.platform);
        const smartBaseLabel = cfg && cfg.baseWildcards > 1 ? `Hasta ${cfg.baseWildcards} perfiles Smart base` : "1 perfil Smart base";
        const baseCreds = getBaseCredentialsForAccount(account);

        if (extraGroup) extraGroup.style.display = "block";
        if (extraInput) extraInput.value = Number(account.extraCost || 0);
        if (baseBanner) baseBanner.style.display = "block";
        if (baseDisplay) baseDisplay.textContent = baseCreds.email;

        if (pairedCommon) {
            if (emailLabel) emailLabel.textContent = "Correo Base (Comodín • editar en Común)";
            if (emailInputEl) {
                emailInputEl.value = baseCreds.email;
                emailInputEl.readOnly = true;
                emailInputEl.classList.add("input-readonly");
            }
            if (passInputEl) {
                passInputEl.value = baseCreds.password;
                passInputEl.readOnly = true;
                passInputEl.classList.add("input-readonly");
            }
        } else {
            if (emailLabel) emailLabel.textContent = "Correo Base (Comodín)";
        }

        if (pairedCommon && !hasLegacyCost) {
            if (costGroup) costGroup.style.display = "none";
            if (costInput) {
                costInput.required = false;
                costInput.value = 0;
            }
            if (pricingGrid) pricingGrid.className = "grid-2";
            if (legacyHint) legacyHint.style.display = "none";
            if (smartIncludedNote) {
                smartIncludedNote.textContent = `💡 ${smartBaseLabel} ya está incluido en el costo de ${pairedCommon.deviceType} ($${Number(pairedCommon.cost || 0).toFixed(2)}). Este valor es aparte y solo se suma si ocupás un ➕ Miembro Extra.`;
            }
        } else {
            if (costGroup) costGroup.style.display = "block";
            if (costInput) costInput.required = true;
            if (pricingGrid) pricingGrid.className = "grid-3";
            if (costLabel) costLabel.textContent = pairedCommon ? "Costo Base (legacy)" : "Costo Mensual Base ($)";
            if (legacyHint) legacyHint.style.display = pairedCommon && hasLegacyCost ? "block" : "none";
            if (smartIncludedNote) {
                smartIncludedNote.textContent = `💡 ${smartBaseLabel} ya está incluido en la cuenta base ($0 extra). Este valor es aparte y solo se suma si ocupás un ➕ Miembro Extra.`;
            }
        }
    } else {
        const isCommon = isCommonSubtype(account.platform, account.deviceType);
        if (extraGroup) extraGroup.style.display = "none";
        if (costGroup) costGroup.style.display = "block";
        if (costInput) costInput.required = true;
        if (pricingGrid) pricingGrid.className = "grid-3";
        if (costLabel) costLabel.textContent = isCommon ? "Costo Cuenta Base ($)" : "Costo Mensual";
        if (legacyHint) legacyHint.style.display = "none";
        if (baseBanner) baseBanner.style.display = "none";
        if (emailLabel) emailLabel.textContent = "Correo Electrónico";
    }

    openModal("editAccountModal");
}

function zeroLegacySmartCost() {
    const costInput = document.getElementById("editAccCost");
    const legacyHint = document.getElementById("editAccLegacyCostHint");
    if (costInput) costInput.value = 0;
    if (legacyHint) legacyHint.style.display = "none";
}

document.getElementById("editAccountForm").addEventListener("submit", function (e) {
    e.preventDefault();
    const id = parseInt(document.getElementById("editAccId").value, 10);
    const account = appData.accounts.find((a) => a.id === id);

    if (account) {
        const oldEmail = account.email;
        const oldBaseEmail = getAccountBaseEmailDisplay(account);
        const oldPassword = account.password;
        const newEmail = document.getElementById("editAccEmail").value.trim();
        const newPassword = document.getElementById("editAccPassword").value;
        const isSmart = isSmartSubtype(account.platform, account.deviceType);
        const isCommon = isCommonSubtype(account.platform, account.deviceType);

        if (!account.baseEmail) account.baseEmail = oldBaseEmail;

        account.email = newEmail;
        account.password = newPassword;
        account.pricePerProfile = parseFloat(document.getElementById("editAccPrice").value);
        account.cost = parseFloat(document.getElementById("editAccCost").value) || 0;
        account.nextPayment = document.getElementById("editAccNextPayment").value;
        if (isSmart) {
            account.extraCost = parseFloat(document.getElementById("editAccExtraCost").value) || 0;
        } else {
            account.baseEmail = newEmail;
            if (isCommon && (newEmail !== oldBaseEmail || newPassword !== oldPassword)) {
                const cfg = getHybridConfig(account.platform);
                const pairedSmart = appData.accounts.find(
                    (a) => a.platform === account.platform && a.deviceType === cfg.smartSubtype && getAccountBaseEmail(a) === oldBaseEmail.toLowerCase()
                );
                if (pairedSmart) {
                    pairedSmart.baseEmail = newEmail;
                    pairedSmart.email = newEmail;
                    pairedSmart.password = newPassword;
                    (pairedSmart.profiles || []).forEach((p) => {
                        if (p.occupied) syncClientAssignmentWithProfile(pairedSmart, p);
                    });
                }
            }
        }

        const emailChanged = newEmail !== oldEmail;
        const passwordChanged = newPassword !== oldPassword;
        let clientsUpdated = 0;

        if (emailChanged || passwordChanged) {
            (account.profiles || []).forEach((p) => {
                if (!p.occupied || !p.clientId) return;
                const hadPerProfileCustom = !!(p.customEmail && p.customEmail.trim());
                syncClientAssignmentWithProfile(account, p);
                if (!hadPerProfileCustom) clientsUpdated++;
            });

            appData.clients.forEach((client) => {
                (client.assignments || []).forEach((ass) => {
                    if (ass.platform !== account.platform) return;
                    if (platformHasSubtypes(account.platform) && ass.deviceType !== account.deviceType) return;
                    if (ass.accountId === account.id) return;
                    if (ass.accountEmail === oldEmail && !ass.usesDifferentEmail) {
                        if (emailChanged) {
                            ass.accountEmail = newEmail;
                            if (!isSmart) ass.baseAccountEmail = newEmail;
                        }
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
        releaseProfileSlot(profile);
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
            const customEmails = (acc.profiles || []).map((p) => p.customEmail || "").join(" ");
            const hay = `${acc.platform} ${acc.deviceType || ""} ${acc.email} ${acc.baseEmail || ""} ${customEmails}`.toLowerCase();
            if (!hay.includes(query)) return false;
        }
        return true;
    };

    const groupedIds = new Set();
    const groups = [];

    appData.accounts.forEach((account) => {
        if (!platformHasSubtypes(account.platform)) return;
        const baseKey = getAccountBaseEmail(account);
        const baseDisplay = getAccountBaseEmailDisplay(account);
        let group = groups.find((g) => g.platform === account.platform && g.baseKey === baseKey);
        if (!group) {
            group = { platform: account.platform, baseKey, email: baseDisplay, accounts: [] };
            groups.push(group);
        }
        group.accounts.push(account);
        groupedIds.add(account.id);
    });

    const displayEntries = [];

    groups.forEach((group) => {
        const filteredGroupAccounts = group.accounts.filter(matchesAccount);
        if (filteredGroupAccounts.length === 0) return;
        displayEntries.push({
            kind: "group",
            platform: group.platform,
            sortEmail: group.email,
            data: { ...group, accounts: filteredGroupAccounts },
        });
    });

    appData.accounts.forEach((account) => {
        if (groupedIds.has(account.id)) return;
        if (!matchesAccount(account)) return;
        displayEntries.push({
            kind: "single",
            platform: account.platform,
            sortEmail: getAccountBaseEmailDisplay(account),
            data: account,
        });
    });

    displayEntries.sort((a, b) => compareAccountsAlphabetically(a.platform, a.sortEmail, b.platform, b.sortEmail));

    const renderedCount = displayEntries.length;
    displayEntries.forEach((entry) => {
        if (entry.kind === "group") {
            grid.appendChild(buildGroupedAccountCard(entry.data));
        } else {
            grid.appendChild(buildSingleAccountCard(entry.data));
        }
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
    const extraUnit = getAccountExtraCostUnit(account);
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
            className = profile.isExtra ? "slot-extra-available" : "slot-available";
            title = profile.isExtra
                ? `➕ Miembro Extra libre (costo $0 hoy${extraUnit > 0 ? "; suma +$" + extraUnit.toFixed(0) + "/mes al venderse" : ""} • click para bloquear)`
                : "Disponible base (click para no vender este perfil)";
            clickHandler = `onclick="toggleProfileBlock(${account.id}, ${profile.number})"`;
        }
        const hasCustomEmail = !!(profile.customEmail && profile.customEmail.trim().toLowerCase() !== getAccountBaseEmail(account));
        const customEmailClass = hasCustomEmail ? " slot-custom-email" : "";
        const customEmailTitle = hasCustomEmail ? ` • 📧 Usa otro correo: ${profile.customEmail.trim()}` : "";
        const tagClass = profile.isExtra ? " slot-extra" : profile.wildcard ? " slot-wildcard" : "";
        const tagTitle = profile.isExtra
            ? (profile.occupied ? ` • ➕ Miembro Extra activo${extraUnit > 0 ? " (+$" + extraUnit.toFixed(0) + "/mes)" : ""}` : "")
            : profile.wildcard
                ? " • 🔀 Comodín base ($0 extra, movible entre Común y Smart)"
                : "";
        html += `<div class="profile-slot ${className}${tagClass}${customEmailClass}" title="${title}${tagTitle}${customEmailTitle}" ${clickHandler}>${idx + 1}</div>`;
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

    const totalGroupCost = orderedAccounts.reduce((s, a) => s + getAccountMonthlyCost(a), 0);
    const totalGroupExtrasOccupied = orderedAccounts.reduce((s, a) => s + getAccountOccupiedExtras(a), 0);

    const card = document.createElement("div");
    card.className = "platform-card platform-card-grouped";

    let sectionsHtml = "";
    orderedAccounts.forEach((account, idx) => {
        const sellableProfiles = account.profiles.filter(isProfileSellable).length;
        const blockedProfiles = account.profiles.filter((p) => !p.occupied && p.blocked).length;
        const wildcardProfiles = account.profiles.filter((p) => p.wildcard && !p.isExtra);
        const freeWildcardCount = wildcardProfiles.filter(isProfileSellable).length;
        const totalExtras = getAccountTotalExtras(account);
        const occupiedExtras = getAccountOccupiedExtras(account);
        const extraUnit = getAccountExtraCostUnit(account);
        const sectionCost = getAccountMonthlyCost(account);

        const isSmartSec = isSmartSubtype(account.platform, account.deviceType);
        const legacySmartBase = isSmartSec ? Number(account.cost || 0) : 0;
        let costChip;
        if (isSmartSec) {
            if (occupiedExtras > 0 && extraUnit > 0) {
                costChip = `+$${(occupiedExtras * extraUnit).toFixed(0)} extra`;
            } else if (legacySmartBase > 0) {
                costChip = `$${legacySmartBase.toFixed(0)} ⚠️`;
            } else if (extraUnit > 0) {
                costChip = `Base $0 • +$${extraUnit.toFixed(0)}/ex`;
            } else {
                costChip = "Base incluido";
            }
        } else {
            costChip = `$${sectionCost.toFixed(0)} base`;
        }

        let altCredsHtml = "";
        if (isSmartSec) {
            const altItems = [];
            (account.profiles || []).forEach((p, pIdx) => {
                if (!p.isExtra) return;
                if (!p.customEmail || !p.customEmail.trim()) return;
                if (p.customEmail.trim().toLowerCase() === getAccountBaseEmail(account)) return;
                const ownerTag = p.customCredOwner === "client_email"
                    ? '<span class="smart-alt-cred-tag tag-client">👤 Correo del cliente</span>'
                    : '<span class="smart-alt-cred-tag">⚠️ Otro Gmail</span>';
                const occClient = p.occupied && p.clientId ? appData.clients.find((c) => c.pin === p.clientId) : null;
                const slotLabel = `#${pIdx + 1} ➕${occClient ? ` • ${occClient.firstName || occClient.name}` : ""}`;
                altItems.push(`
                    <div class="smart-alt-cred-item">
                        <div class="smart-alt-cred-top">
                            <div style="display: flex; align-items: center; gap: 5px; flex-wrap: wrap;">
                                <strong style="color: var(--text-primary);">${slotLabel}</strong>
                                ${ownerTag}
                            </div>
                            <div style="display: flex; gap: 4px;">
                                <button type="button" class="btn-copy-sm" style="padding: 2px 7px; font-size: 10.5px;" onclick="copySmartProfileCredentials(${account.id}, ${p.number})" title="Copiar credenciales de este Miembro Extra">📋</button>
                                <button type="button" class="btn-copy-sm" style="padding: 2px 7px; font-size: 10.5px;" onclick="openSmartProfileCredsModal(${account.id}, ${p.number})" title="Editar correo/clave de este Miembro Extra">✏️</button>
                            </div>
                        </div>
                        <div class="smart-alt-cred-row">
                            <span>📧 ${p.customEmail.trim()}</span>
                            <span style="color: #fcd34d;">🔑 ${(p.customCredOwner === "client_email" && (p.clientManagesPassword || !(p.customPassword && p.customPassword.trim()))) ? "A cargo del cliente" : (p.customPassword || "—")}</span>
                        </div>
                    </div>
                `);
            });

            if (altItems.length > 0) {
                altCredsHtml = `<div class="smart-alt-creds-list">${altItems.join("")}</div>`;
            }
        }

        sectionsHtml += `
            <div class="account-subsection"${idx > 0 ? ' style="margin-top: 14px; padding-top: 14px; border-top: 1px dashed var(--border-strong);"' : ""}>
                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px; gap: 8px; flex-wrap: wrap;">
                    <span class="platform-subtype">${account.deviceType}</span>
                    <div style="display: flex; align-items: center; gap: 6px;">
                        <span class="highlight-primary" style="font-size: 12px; font-family: var(--font-mono);">$${account.pricePerProfile.toFixed(2)}</span>
                        <span style="font-size: 11px; color: var(--text-muted); font-family: var(--font-mono);" title="Costo mensual real de esta sección">(${costChip})</span>
                        ${isSmartSec ? `<button type="button" class="btn btn-ghost btn-icon" onclick="openWildcardManagerModal(${account.id})" title="Elegir o intercambiar quién usa el Comodín base vs Miembros Extra">🎯</button>` : ""}
                        ${isSmartSec && totalExtras > 0 ? `<button type="button" class="btn btn-ghost btn-icon" onclick="openSmartProfileCredsModal(${account.id})" title="Editar correo/contraseña de Miembros Extra">🔑</button>` : ""}
                        ${wildcardProfiles.length > 0 ? `<button type="button" class="btn btn-ghost btn-icon" onclick="moveWildcardProfile(${account.id})" title="Mover comodín libre entre Común y Smart (si no existe Smart, la crea sola)">🔀</button>` : ""}
                        <button type="button" class="btn btn-secondary btn-icon" onclick="editAccount(${account.id})" title="Editar cuenta">✏️</button>
                    </div>
                </div>
                ${buildProfileSlotsHtml(account)}
                ${altCredsHtml}
                <div style="margin-top: 6px; display: flex; justify-content: space-between; align-items: center; font-size: 11.5px; color: var(--text-muted); gap: 8px; flex-wrap: wrap;">
                    <span>Pago: <span class="date-display">${formatDate(account.nextPayment)}</span></span>
                    <div style="display: flex; gap: 5px; flex-wrap: wrap;">
                        ${wildcardProfiles.length > 0 ? `<span class="badge" style="background: rgba(59,130,246,0.16); color: #93c5fd; border: 1px solid rgba(59,130,246,0.35);" title="Comodines base libres/totales">🔀 ${freeWildcardCount}/${wildcardProfiles.length}</span>` : ""}
                        ${totalExtras > 0 ? `<span class="badge ${occupiedExtras > 0 ? "badge-extra-active" : "badge-extra"}" title="Miembros Extra ocupados/máximos${extraUnit > 0 ? " ($" + extraUnit.toFixed(0) + " c/u)" : ""}">➕ ${occupiedExtras}/${totalExtras}</span>` : ""}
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
            <div style="text-align: right; flex-shrink: 0;">
                <div style="font-size: 12px; font-family: var(--font-mono); color: #fda4af; font-weight: 700;" title="Costo mensual real (Base + Extras ocupados)">💸 $${totalGroupCost.toFixed(0)}/m</div>
                ${totalGroupExtrasOccupied > 0 ? `<div style="font-size: 10.5px; color: #fcd34d;">+${totalGroupExtrasOccupied} extra${totalGroupExtrasOccupied > 1 ? "s" : ""}</div>` : ""}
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

    const cfg = getHybridConfig(account.platform);
    const subtypes = Object.keys((PLATFORM_CONFIG[account.platform] || {}).subtypes || {});
    const otherDeviceType = subtypes.find((s) => s !== account.deviceType);
    if (!otherDeviceType) {
        alert("⚠️ Esta plataforma no tiene un subtipo pareja configurado.");
        return;
    }

    const freeWildcard = account.profiles.find((p) => p.wildcard && !p.isExtra && isProfileSellable(p));
    if (!freeWildcard) {
        alert(`⚠️ No hay perfiles comodín base libres en ${account.deviceType} para mover (los ➕ Miembros Extra son solo Smart y no se mueven).`);
        return;
    }

    const baseKey = getAccountBaseEmail(account);
    const baseDisplay = getAccountBaseEmailDisplay(account);
    const pairedAccount = appData.accounts.find(
        (a) => a.platform === account.platform && getAccountBaseEmail(a) === baseKey && a.deviceType === otherDeviceType
    );

    // Si pasamos de Común → Smart y todavía NO existe la sección Smart, se crea automáticamente
    if (!pairedAccount) {
        if (cfg && otherDeviceType === cfg.smartSubtype) {
            const savedSmart = getSavedSmartPricing(account.platform);
            if (!savedSmart) {
                document.getElementById("autoSmartSourceAccountId").value = account.id;
                document.getElementById("autoSmartSetupTitle").textContent = `✨ Configurar ${account.platform} (${cfg.smartSubtype}) — 1ra vez`;
                document.getElementById("autoSmartSetupDesc").textContent =
                    `Todavía no hay ningún precio de ${cfg.smartSubtype} registrado para ${account.platform}. Guardalo ahora y todas las próximas cuentas crearán ${cfg.smartSubtype} automáticamente con este valor (después podés modificarlo cuando quieras).`;
                document.getElementById("autoSmartPriceLabel").textContent = `Precio de venta por perfil ${cfg.smartSubtype} ($)`;
                document.getElementById("autoSmartPrice").value = "";
                document.getElementById("autoSmartExtraCost").value = 0;
                openModal("autoSmartSetupModal");
                return;
            }

            const extraNote = cfg.extraSmart > 0
                ? ` + ${cfg.extraSmart} ➕ Miembro${cfg.extraSmart > 1 ? "s" : ""} Extra`
                : "";
            const costNote = savedSmart.extraCost > 0 ? ` • Extra: +$${savedSmart.extraCost.toFixed(0)}/m` : "";
            if (!confirm(`¿Mover comodín a ${cfg.smartSubtype} en ${baseDisplay}?\n\nSe creará automáticamente la sección ${cfg.smartSubtype} (1 comodín base${extraNote}) a $${savedSmart.price.toFixed(2)}/perfil${costNote}.`)) {
                return;
            }
            executeAutoCreateSmartAndMoveWildcard(account, savedSmart.price, savedSmart.extraCost);
            return;
        }

        alert(`⚠️ Todavía no existe la cuenta de ${otherDeviceType} para ${baseDisplay}. Creala primero desde "+ Nueva Cuenta".`);
        return;
    }

    if (!confirm(`¿Mover un perfil comodín base ($0 extra) de ${account.deviceType} a ${otherDeviceType}?\n\n${baseDisplay}`)) {
        return;
    }

    account.profiles = account.profiles.filter((p) => p !== freeWildcard);
    account.maxProfiles = account.profiles.length;

    const nextNumber = pairedAccount.profiles.reduce((max, p) => Math.max(max, p.number), 0) + 1;
    pairedAccount.profiles.push({
        number: nextNumber,
        occupied: false,
        clientId: null,
        expiryDate: null,
        blocked: false,
        wildcard: true,
        isExtra: false,
    });
    pairedAccount.maxProfiles = pairedAccount.profiles.length;

    saveData().then(() => {
        updateAllViews();
        showNotification(`✅ Comodín movido: ${account.deviceType} → ${otherDeviceType}`, "success");
    });
}

function executeAutoCreateSmartAndMoveWildcard(commonAccount, smartPrice, smartExtraCost) {
    const cfg = getHybridConfig(commonAccount.platform);
    if (!cfg) return;

    const freeWildcard = commonAccount.profiles.find((p) => p.wildcard && !p.isExtra && isProfileSellable(p));
    if (!freeWildcard) {
        alert("⚠️ No se encontró un comodín libre para mover.");
        return;
    }

    const baseDisplay = getAccountBaseEmailDisplay(commonAccount);
    if (!commonAccount.baseEmail) commonAccount.baseEmail = baseDisplay;

    commonAccount.profiles = commonAccount.profiles.filter((p) => p !== freeWildcard);
    commonAccount.maxProfiles = commonAccount.profiles.length;

    const smartProfiles = [
        {
            number: 1,
            occupied: false,
            clientId: null,
            expiryDate: null,
            blocked: false,
            wildcard: true,
            isExtra: false,
        },
        ...Array(cfg.extraSmart).fill(null).map((_, i) => ({
            number: i + 2,
            occupied: false,
            clientId: null,
            expiryDate: null,
            blocked: false,
            wildcard: false,
            isExtra: true,
        })),
    ];

    appData.accounts.push({
        id: Date.now(),
        platform: commonAccount.platform,
        deviceType: cfg.smartSubtype,
        baseEmail: baseDisplay,
        email: commonAccount.email,
        password: commonAccount.password,
        maxProfiles: smartProfiles.length,
        cost: 0,
        extraCost: Number(smartExtraCost || 0),
        pricePerProfile: Number(smartPrice),
        nextPayment: commonAccount.nextPayment,
        profiles: smartProfiles,
    });

    saveData().then(() => {
        updateAllViews();
        showNotification(`✨ Sección ${cfg.smartSubtype} de ${commonAccount.platform} creada automáticamente y comodín movido`, "success");
    });
}

document.getElementById("autoSmartSetupForm").addEventListener("submit", function (e) {
    e.preventDefault();
    const accountId = parseInt(document.getElementById("autoSmartSourceAccountId").value, 10);
    const price = parseFloat(document.getElementById("autoSmartPrice").value);
    const extraCost = parseFloat(document.getElementById("autoSmartExtraCost").value) || 0;

    if (isNaN(price) || price < 0) {
        alert("⚠️ Ingresá un precio de venta válido para Smart.");
        return;
    }

    const commonAccount = appData.accounts.find((a) => a.id === accountId);
    if (!commonAccount) {
        closeModal("autoSmartSetupModal");
        return;
    }

    const cfg = getHybridConfig(commonAccount.platform);
    if (!appData.platformDefaults) appData.platformDefaults = {};
    const defKey = getPlatformDefaultKey(commonAccount.platform, cfg.smartSubtype);
    appData.platformDefaults[defKey] = {
        price,
        cost: 0,
        extraCost,
    };

    closeModal("autoSmartSetupModal");
    executeAutoCreateSmartAndMoveWildcard(commonAccount, price, extraCost);
});

// =========================================================
// Credenciales Alternativas en Perfiles Smart
// =========================================================

function openWildcardManagerModal(accountId) {
    const account = appData.accounts.find((a) => a.id === accountId);
    if (!account) return;

    document.getElementById("wildcardMgrAccountId").value = account.id;
    document.getElementById("wildcardMgrTitle").textContent = `🎯 Elegir Comodín — ${account.platform} (${account.deviceType})`;
    document.getElementById("wildcardMgrBaseEmail").textContent = getBaseCredentialsForAccount(account).email;

    renderWildcardManagerContent(account);
    openModal("wildcardManagerModal");
}

function openWildcardManagerForClientPin(pin, assignmentIndex) {
    const client = appData.clients.find((c) => c.pin === pin);
    if (!client || !client.assignments) return;
    const ass = client.assignments[assignmentIndex];
    if (!ass) return;
    const found = findAssignedProfile(client, ass);
    if (!found) {
        alert("⚠️ No se encontró la cuenta Smart vinculada.");
        return;
    }
    openWildcardManagerModal(found.account.id);
}

function renderWildcardManagerContent(account) {
    const container = document.getElementById("wildcardMgrContent");
    if (!container || !account) return;

    const profiles = account.profiles || [];
    const baseSlots = profiles.map((p, idx) => ({ p, idx })).filter(({ p }) => !p.isExtra);
    const extraSlots = profiles.map((p, idx) => ({ p, idx })).filter(({ p }) => p.isExtra);
    const freeBaseSlots = baseSlots.filter(({ p }) => isProfileSellable(p));
    const freeExtraSlots = extraSlots.filter(({ p }) => isProfileSellable(p));
    const extraUnit = getAccountExtraCostUnit(account);
    const baseCreds = getBaseCredentialsForAccount(account);

    let html = "";

    // Bloque 1: Comodín(es) Base
    html += `<div class="wildcard-mgr-section">`;
    html += `<div class="wildcard-mgr-title" style="color: #93c5fd;">
        <span>🔀 Comodín Base (correo base • $0 extra)</span>
        <span>${baseSlots.length} cupo${baseSlots.length === 1 ? "" : "s"}</span>
    </div>`;

    if (baseSlots.length === 0) {
        const pairedCommon = getPairedHybridAccount(account);
        const commonHasFreeWildcard = pairedCommon && (pairedCommon.profiles || []).some((p) => p.wildcard && !p.isExtra && isProfileSellable(p));
        html += `<div style="font-size: 12.5px; color: var(--text-secondary); line-height: 1.45;">
            El comodín base está actualmente en la sección Común.
            ${commonHasFreeWildcard ? `<div style="margin-top: 8px;"><button type="button" class="btn btn-primary" style="padding: 6px 12px; font-size: 12px;" onclick="closeModal('wildcardManagerModal'); moveWildcardProfile(${pairedCommon.id});">🔀 Traer Comodín a ${account.deviceType}</button></div>` : ""}
        </div>`;
    } else {
        baseSlots.forEach(({ p, idx }) => {
            const client = p.occupied && p.clientId ? appData.clients.find((c) => c.pin === p.clientId) : null;
            const statusHtml = p.occupied
                ? `<strong style="color: var(--text-primary);">👤 ${client ? client.name : "PIN " + p.clientId}</strong> <span style="font-family: var(--font-mono); font-size: 11px; color: #fda4af;">(PIN ${p.clientId})</span>`
                : p.blocked
                    ? `<span style="color: #fcd34d;">🔒 Bloqueado</span>`
                    : `<span style="color: #34d399; font-weight: 600;">🟢 Libre</span>`;

            let actions = "";
            if (p.occupied && freeExtraSlots.length > 0) {
                actions += `<button type="button" class="btn btn-secondary" style="padding: 6px 10px; font-size: 11.5px;" onclick="transferSmartSlot(${account.id}, ${p.number}, ${freeExtraSlots[0].p.number})" title="Pasar a este cliente al Miembro Extra libre y dejar libre el Comodín">⬇️ Pasar a Extra</button>`;
            }

            html += `
                <div class="wildcard-slot-row">
                    <div class="wildcard-slot-info">
                        <div style="font-size: 13px;"><strong>Perfil #${idx + 1}</strong> • ${statusHtml}</div>
                        <div style="font-size: 11.5px; color: var(--text-muted); font-family: var(--font-mono);">📧 ${baseCreds.email} (fijo)</div>
                    </div>
                    <div class="wildcard-slot-actions">${actions}</div>
                </div>
            `;
        });
    }
    html += `</div>`;

    // Bloque 2: Miembros Extra
    html += `<div class="wildcard-mgr-section section-extra">`;
    html += `<div class="wildcard-mgr-title" style="color: #d8b4fe;">
        <span>➕ Miembros Extra (${extraUnit > 0 ? "+$" + extraUnit.toFixed(0) + "/m al ocuparse • " : ""}correo editable)</span>
        <span>${extraSlots.length} cupo${extraSlots.length === 1 ? "" : "s"}</span>
    </div>`;

    if (extraSlots.length === 0) {
        html += `<div style="font-size: 12.5px; color: var(--text-muted);">Esta cuenta no tiene cupos de Miembro Extra.</div>`;
    } else {
        extraSlots.forEach(({ p, idx }) => {
            const client = p.occupied && p.clientId ? appData.clients.find((c) => c.pin === p.clientId) : null;
            const creds = getEffectiveProfileCredentials(account, p);
            const statusHtml = p.occupied
                ? `<strong style="color: var(--text-primary);">👤 ${client ? client.name : "PIN " + p.clientId}</strong> <span style="font-family: var(--font-mono); font-size: 11px; color: #fda4af;">(PIN ${p.clientId})</span>`
                : p.blocked
                    ? `<span style="color: #fcd34d;">🔒 Bloqueado</span>`
                    : `<span style="color: #34d399; font-weight: 600;">🟢 Libre</span>`;

            let actions = "";
            if (p.occupied) {
                if (freeBaseSlots.length > 0) {
                    actions += `<button type="button" class="btn btn-primary" style="padding: 6px 10px; font-size: 11.5px;" onclick="transferSmartSlot(${account.id}, ${p.number}, ${freeBaseSlots[0].p.number})" title="Pasar a este cliente al Comodín base (pasa a usar correo base y libera el Miembro Extra)">⬆️ Pasar a Comodín</button>`;
                } else if (baseSlots.some(({ p: bp }) => bp.occupied)) {
                    baseSlots.filter(({ p: bp }) => bp.occupied).forEach(({ p: bp }) => {
                        const baseClient = appData.clients.find((c) => c.pin === bp.clientId);
                        const shortName = baseClient ? (baseClient.firstName || baseClient.name) : `PIN ${bp.clientId}`;
                        actions += `<button type="button" class="btn btn-warning" style="padding: 6px 10px; font-size: 11.5px;" onclick="transferSmartSlot(${account.id}, ${p.number}, ${bp.number})" title="Intercambiar puestos entre este cliente y ${shortName}">🔄 Cambiar con ${shortName}</button>`;
                    });
                }
            }
            actions += `<button type="button" class="btn btn-ghost" style="padding: 6px 9px; font-size: 11.5px;" onclick="openSmartProfileCredsModal(${account.id}, ${p.number})" title="Editar correo y contraseña de este Miembro Extra">🔑 Correo</button>`;

            const ownerBadge = creds.usesDifferentEmail
                ? (creds.ownerType === "client_email" ? "👤 Cliente" : "📧 Otro Gmail")
                : "🏠 Base";

            html += `
                <div class="wildcard-slot-row">
                    <div class="wildcard-slot-info">
                        <div style="font-size: 13px;"><strong>Perfil #${idx + 1}</strong> • ${statusHtml}</div>
                        <div style="font-size: 11.5px; color: var(--text-muted); font-family: var(--font-mono);">📧 ${creds.email} <span style="opacity: 0.85;">(${ownerBadge})</span></div>
                    </div>
                    <div class="wildcard-slot-actions">${actions}</div>
                </div>
            `;
        });
    }
    html += `</div>`;

    container.innerHTML = html;
}

function findAssignmentForSlot(client, account, profileNumber) {
    if (!client || !Array.isArray(client.assignments)) return null;
    return client.assignments.find((a) => {
        if (a.platform !== account.platform) return false;
        if (platformHasSubtypes(account.platform) && a.deviceType !== account.deviceType) return false;
        if (a.profileNumber !== profileNumber) return false;
        if (a.accountId && a.accountId === account.id) return true;
        const aBase = (a.baseAccountEmail || a.accountEmail || "").trim().toLowerCase();
        return aBase === getAccountBaseEmail(account) || (a.accountEmail || "").trim().toLowerCase() === (account.email || "").trim().toLowerCase();
    }) || null;
}

function transferSmartSlot(accountId, fromProfileNumber, toProfileNumber) {
    const account = appData.accounts.find((a) => a.id === accountId);
    if (!account) return;

    const fromProf = (account.profiles || []).find((p) => p.number === fromProfileNumber);
    const toProf = (account.profiles || []).find((p) => p.number === toProfileNumber);
    if (!fromProf || !toProf || fromProf === toProf || !fromProf.occupied) return;

    const fromClient = appData.clients.find((c) => c.pin === fromProf.clientId);
    const toClient = toProf.occupied ? appData.clients.find((c) => c.pin === toProf.clientId) : null;
    const fromAss = findAssignmentForSlot(fromClient, account, fromProf.number);
    const toAss = toClient ? findAssignmentForSlot(toClient, account, toProf.number) : null;

    const fromLabel = fromClient ? fromClient.name : `PIN ${fromProf.clientId}`;
    const toLabel = toClient ? toClient.name : `PIN ${toProf.clientId}`;

    if (toProf.occupied) {
        const msg = `¿Intercambiar los puestos en ${account.platform} (${account.deviceType})?

` +
            `• ${fromLabel} → ${toProf.isExtra ? "➕ Miembro Extra (correo editable)" : "🔀 Comodín Base (correo base)"}
` +
            `• ${toLabel} → ${fromProf.isExtra ? "➕ Miembro Extra (correo editable)" : "🔀 Comodín Base (correo base)"}

` +
            `Quien pase al Comodín usará el correo de la cuenta base.`;
        if (!confirm(msg)) return;
    } else {
        const destName = toProf.isExtra ? "➕ Miembro Extra (correo editable, suma costo extra)" : "🔀 Comodín Base (correo base, $0 extra)";
        if (!confirm(`¿Mover a ${fromLabel} a ${destName}?`)) return;
    }

    // Limpiar correos personales de clientes que salen de un Miembro Extra para no cruzar credenciales entre clientes
    if (fromProf.isExtra && fromProf.customCredOwner === "client_email") {
        delete fromProf.customEmail;
        delete fromProf.customPassword;
        delete fromProf.customCredOwner;
        delete fromProf.clientManagesPassword;
    }
    if (toProf.occupied && toProf.isExtra && toProf.customCredOwner === "client_email") {
        delete toProf.customEmail;
        delete toProf.customPassword;
        delete toProf.customCredOwner;
        delete toProf.clientManagesPassword;
    }

    if (toProf.occupied) {
        const tmpClientId = fromProf.clientId;
        const tmpExpiry = fromProf.expiryDate;

        fromProf.clientId = toProf.clientId;
        fromProf.expiryDate = toProf.expiryDate;

        toProf.clientId = tmpClientId;
        toProf.expiryDate = tmpExpiry;

        if (fromAss) fromAss.profileNumber = toProf.number;
        if (toAss) toAss.profileNumber = fromProf.number;

        syncClientAssignmentWithProfile(account, fromProf);
        syncClientAssignmentWithProfile(account, toProf);
    } else {
        toProf.occupied = true;
        toProf.blocked = false;
        toProf.clientId = fromProf.clientId;
        toProf.expiryDate = fromProf.expiryDate;

        releaseProfileSlot(fromProf);

        if (fromAss) fromAss.profileNumber = toProf.number;
        syncClientAssignmentWithProfile(account, toProf);
    }

    saveData().then(() => {
        renderWildcardManagerContent(account);
        updateAllViews();
        if (editingClientPin) {
            const editingClient = appData.clients.find((c) => c.pin === editingClientPin);
            if (editingClient && document.getElementById("editClientModal").classList.contains("active")) {
                renderEditCurrentAssignments(editingClient);
            }
        }
        const searchInput = document.getElementById("clientSearch");
        if (searchInput && searchInput.value.trim().length >= 2) {
            searchClients();
        }
        showNotification(
            toClient
                ? `🔄 Intercambio realizado entre ${fromLabel} y ${toLabel}`
                : `✅ ${fromLabel} movido a ${toProf.isExtra ? "➕ Miembro Extra" : "🔀 Comodín Base"}`,
            "success"
        );
    });
}

function openSmartProfileCredsModal(accountId, preselectProfileNumber) {
    const account = appData.accounts.find((a) => a.id === accountId);
    if (!account) return;

    const extraProfiles = (account.profiles || [])
        .map((p, idx) => ({ p, idx }))
        .filter(({ p }) => p.isExtra);

    if (extraProfiles.length === 0) {
        alert("ℹ️ Esta cuenta no tiene Miembros Extra. El Comodín siempre usa el correo y contraseña de la cuenta base.");
        return;
    }

    document.getElementById("smartCredsAccountId").value = account.id;
    document.getElementById("smartCredsModalTitle").textContent = `🔑 Miembros Extra — ${account.platform}`;
    document.getElementById("smartCredsBaseEmail").textContent = getBaseCredentialsForAccount(account).email;

    const select = document.getElementById("smartCredsProfileSelect");
    select.innerHTML = extraProfiles.map(({ p, idx }) => {
        const occClient = p.occupied && p.clientId ? appData.clients.find((c) => c.pin === p.clientId) : null;
        const occText = occClient ? `Ocupado: ${occClient.name} (PIN ${occClient.pin})` : p.occupied ? `Ocupado (PIN ${p.clientId})` : "Libre";
        const altMark = p.customEmail && p.customEmail.trim() ? " • 📧 Otro correo" : "";
        return `<option value="${p.number}">Perfil #${idx + 1} (➕ Miembro Extra) — ${occText}${altMark}</option>`;
    }).join("");

    if (preselectProfileNumber != null && extraProfiles.some(({ p }) => p.number === preselectProfileNumber)) {
        select.value = String(preselectProfileNumber);
    }

    onSmartCredsProfileChange();
    openModal("smartProfileCredsModal");
}

function openSmartCredsForClientPin(pin, assignmentIndex) {
    const client = appData.clients.find((c) => c.pin === pin);
    if (!client || !client.assignments) return;
    const ass = client.assignments[assignmentIndex];
    if (!ass) return;

    const found = findAssignedProfile(client, ass);
    if (!found) {
        alert("⚠️ No se encontró la cuenta vinculada a esta suscripción.");
        return;
    }
    if (!found.profile.isExtra) {
        alert("ℹ️ Este cliente está en el 🔀 Comodín Base, que siempre usa el correo de la cuenta base. Si necesita otro correo, pasalo a un ➕ Miembro Extra desde 🎯 Comodín.");
        return;
    }
    openSmartProfileCredsModal(found.account.id, found.profile.number);
}

function openSmartCredsForAssignment(assignmentIndex) {
    openSmartCredsForClientPin(editingClientPin, assignmentIndex);
}

function onSmartCredsProfileChange() {
    const accountId = parseInt(document.getElementById("smartCredsAccountId").value, 10);
    const profileNumber = parseInt(document.getElementById("smartCredsProfileSelect").value, 10);
    const account = appData.accounts.find((a) => a.id === accountId);
    if (!account) return;
    const profile = (account.profiles || []).find((p) => p.number === profileNumber);
    if (!profile) return;

    const modeSelect = document.getElementById("smartCredsMode");
    const emailInput = document.getElementById("smartCredsEmail");
    const passInput = document.getElementById("smartCredsPassword");
    const ownPassChk = document.getElementById("smartCredsClientOwnPass");

    if (profile.customEmail && profile.customEmail.trim()) {
        const isClientMode = profile.customCredOwner === "client_email";
        modeSelect.value = isClientMode ? "client_email" : "other_gmail";
        emailInput.value = profile.customEmail.trim();
        const isClientManaged = isClientMode && (!!profile.clientManagesPassword || !(profile.customPassword && String(profile.customPassword).trim()));
        if (ownPassChk) ownPassChk.checked = isClientManaged;
        passInput.value = isClientManaged ? "" : (profile.customPassword || "");
    } else {
        modeSelect.value = "base";
        emailInput.value = "";
        passInput.value = "";
        if (ownPassChk) ownPassChk.checked = false;
    }

    onSmartCredsModeChange();
}

function onSmartCredsClientOwnPassChange() {
    const mode = document.getElementById("smartCredsMode").value;
    const ownPassChk = document.getElementById("smartCredsClientOwnPass");
    const passGroup = document.getElementById("smartCredsPasswordGroup");
    const passInput = document.getElementById("smartCredsPassword");

    if (mode === "client_email" && ownPassChk && ownPassChk.checked) {
        if (passGroup) passGroup.style.display = "none";
        if (passInput) passInput.required = false;
    } else {
        if (passGroup) passGroup.style.display = "block";
        if (passInput) passInput.required = false;
    }
}

function onSmartCredsModeChange() {
    const mode = document.getElementById("smartCredsMode").value;
    const fields = document.getElementById("smartCredsCustomFields");
    const emailInput = document.getElementById("smartCredsEmail");
    const passLabel = document.getElementById("smartCredsPasswordLabel");
    const passHint = document.getElementById("smartCredsPasswordHint");
    const clientPassWrap = document.getElementById("smartCredsClientPassToggleWrap");
    const ownPassChk = document.getElementById("smartCredsClientOwnPass");

    if (mode === "base") {
        fields.style.display = "none";
        emailInput.required = false;
    } else {
        fields.style.display = "block";
        emailInput.required = true;
        if (mode === "client_email") {
            if (clientPassWrap) clientPassWrap.style.display = "block";
            passLabel.textContent = "Contraseña que le pusiste vos (si no la configuró el cliente)";
            passHint.textContent = "Si la dejás vacía o tildás la casilla de arriba, figurará como 'A cargo del cliente'. Al dar de baja al cliente, su correo se limpia solo.";
        } else {
            if (clientPassWrap) clientPassWrap.style.display = "none";
            if (ownPassChk) ownPassChk.checked = false;
            passLabel.textContent = "Contraseña de tu correo alternativo";
            passHint.textContent = "Se conserva en este perfil para futuras asignaciones y se copia directo al cliente.";
        }
        onSmartCredsClientOwnPassChange();
    }
}

document.getElementById("smartProfileCredsForm").addEventListener("submit", function (e) {
    e.preventDefault();
    const accountId = parseInt(document.getElementById("smartCredsAccountId").value, 10);
    const profileNumber = parseInt(document.getElementById("smartCredsProfileSelect").value, 10);
    const mode = document.getElementById("smartCredsMode").value;
    const email = document.getElementById("smartCredsEmail").value.trim();
    const ownPassChk = document.getElementById("smartCredsClientOwnPass");
    const rawPassword = document.getElementById("smartCredsPassword").value;

    const account = appData.accounts.find((a) => a.id === accountId);
    if (!account) return;
    const profile = (account.profiles || []).find((p) => p.number === profileNumber);
    if (!profile) return;
    if (!profile.isExtra) {
        alert("⚠️ El Comodín Base siempre usa el correo y contraseña de la cuenta base. Solo los Miembros Extra pueden editar correo/clave.");
        return;
    }

    if (mode === "base") {
        delete profile.customEmail;
        delete profile.customPassword;
        delete profile.customCredOwner;
        delete profile.clientManagesPassword;
    } else {
        if (!email) {
            alert("⚠️ Ingresá el correo electrónico para este perfil Smart.");
            return;
        }
        const isClientManaged = mode === "client_email" && ((ownPassChk && ownPassChk.checked) || !rawPassword.trim());
        profile.customEmail = email;
        profile.customPassword = isClientManaged ? "" : rawPassword;
        profile.customCredOwner = mode;
        profile.clientManagesPassword = isClientManaged;
    }

    if (profile.occupied) {
        syncClientAssignmentWithProfile(account, profile);
    }

    saveData().then(() => {
        closeModal("smartProfileCredsModal");
        updateAllViews();
        if (editingClientPin) {
            const editingClient = appData.clients.find((c) => c.pin === editingClientPin);
            if (editingClient && document.getElementById("editClientModal").classList.contains("active")) {
                renderEditCurrentAssignments(editingClient);
            }
        }
        if (document.getElementById("wildcardManagerModal").classList.contains("active")) {
            const mgrId = parseInt(document.getElementById("wildcardMgrAccountId").value, 10);
            const mgrAcc = appData.accounts.find((a) => a.id === mgrId);
            if (mgrAcc) renderWildcardManagerContent(mgrAcc);
        }
        const searchInput = document.getElementById("clientSearch");
        if (searchInput && searchInput.value.trim().length >= 2) {
            searchClients();
        }
        showNotification(
            mode === "base"
                ? "✅ Perfil restaurado al correo de la cuenta base"
                : `✅ Credenciales guardadas (${email}) sin desvincular de ${getAccountBaseEmailDisplay(account)}`,
            "success"
        );
    });
});

function copySmartProfileCredentials(accountId, profileNumber) {
    const account = appData.accounts.find((a) => a.id === accountId);
    if (!account) return;
    const profile = (account.profiles || []).find((p) => p.number === profileNumber);
    if (!profile) return;

    const creds = getEffectiveProfileCredentials(account, profile);
    const tempAss = {
        platform: account.platform,
        deviceType: account.deviceType,
        accountEmail: creds.email,
        password: creds.password,
        usesDifferentEmail: creds.usesDifferentEmail,
        credentialOwner: creds.ownerType,
        clientManagesPassword: creds.clientManagesPassword,
    };
    copyToClipboard(formatAssignmentCredentials(tempAss), `✅ Copiadas credenciales de ${account.platform} (${creds.email})`);
}

function copySmartAccountCredentials(accountId) {
    const account = appData.accounts.find((a) => a.id === accountId);
    if (!account) return;
    const tempAss = {
        platform: account.platform,
        deviceType: account.deviceType,
        accountEmail: account.email,
        password: account.password,
        usesDifferentEmail: (account.email || "").trim().toLowerCase() !== getAccountBaseEmail(account),
        credentialOwner: "other_gmail",
        clientManagesPassword: false,
    };
    copyToClipboard(formatAssignmentCredentials(tempAss), `✅ Copiadas credenciales Smart (${account.email})`);
}

function copyFromSmartCredsModal() {
    const accountId = parseInt(document.getElementById("smartCredsAccountId").value, 10);
    const mode = document.getElementById("smartCredsMode").value;
    const ownPassChk = document.getElementById("smartCredsClientOwnPass");
    const account = appData.accounts.find((a) => a.id === accountId);
    if (!account) return;

    const email = mode === "base" ? account.email : document.getElementById("smartCredsEmail").value.trim();
    const rawPass = mode === "base" ? account.password : document.getElementById("smartCredsPassword").value;
    const isClientManaged = mode === "client_email" && ((ownPassChk && ownPassChk.checked) || !rawPass.trim());
    if (!email) {
        alert("⚠️ Ingresá un correo primero para copiar.");
        return;
    }

    const tempAss = {
        platform: account.platform,
        deviceType: account.deviceType,
        accountEmail: email,
        password: isClientManaged ? "" : rawPass,
        usesDifferentEmail: mode !== "base" && email.toLowerCase() !== getAccountBaseEmail(account),
        credentialOwner: mode,
        clientManagesPassword: isClientManaged,
    };
    copyToClipboard(formatAssignmentCredentials(tempAss), `✅ Credenciales copiadas (${email})`);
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

    Object.entries(grouped)
        .sort((a, b) => a[0].localeCompare(b[0], "es", { sensitivity: "base" }))
        .forEach(([, accounts]) => {
        accounts.sort((a, b) => compareAccountsAlphabetically(a.platform, getAccountBaseEmailDisplay(a), b.platform, getAccountBaseEmailDisplay(b)));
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
                <span class="badge badge-success">${formatAvailableBreakdown(accounts)}</span>
            </div>
            ${accounts.length > 1 ? `
            <div class="form-group" style="margin-bottom: 12px;">
                <label style="font-size: 12px; color: var(--text-secondary);">🎯 Cuenta específica (opcional)</label>
                <select class="account-select" data-platform="${platform}" data-device="${deviceType}" onchange="onAccountSelectChange(this)">
                    <option value="">Automático (reparte entre las cuentas con cupo)</option>
                    ${accounts.map((a) => `<option value="${a.id}">${getAccountBaseEmailDisplay(a)} — ${formatAvailableBreakdown([a])}</option>`).join("")}
                </select>
            </div>
            ` : ""}
            ${buildSmartSlotPrefSelectorHtml(accounts, "slot-pref-select", "onSlotPrefChange(this)")}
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

function updateCardMaxQuantity(card) {
    if (!card) return;
    const qtyInput = card.querySelector(".quantity-input, .edit-quantity-input");
    if (!qtyInput) return;
    const accountSelect = card.querySelector(".account-select");
    const slotPrefSelect = card.querySelector(".slot-pref-select, .edit-slot-pref-select");
    const slotPref = slotPrefSelect ? slotPrefSelect.value : "auto";

    let accounts;
    if (accountSelect && accountSelect.value) {
        const account = appData.accounts.find((a) => a.id === parseInt(accountSelect.value, 10));
        accounts = account ? [account] : [];
    } else {
        const platform = qtyInput.dataset.platform;
        const deviceType = qtyInput.dataset.device;
        accounts = appData.accounts.filter((a) =>
            a.platform === platform && (!platformHasSubtypes(platform) || a.deviceType === deviceType)
        );
    }

    const max = countSellableByPreference(accounts, slotPref);
    qtyInput.max = max;
    if (parseInt(qtyInput.value, 10) > max) qtyInput.value = Math.max(max, 1);
}

function onAccountSelectChange(selectEl) {
    updateCardMaxQuantity(selectEl.closest(".platform-pick-card"));
    updatePriceSummary();
}

function onSlotPrefChange(selectEl) {
    updateCardMaxQuantity(selectEl.closest(".platform-pick-card, .edit-pick-card"));
    updatePriceSummary();
    updateEditPriceSummary();
}

function addToCart(btn, platform, deviceType, accountIds) {
    const container = btn.closest(".platform-pick-card");
    const accountSelect = container.querySelector(".account-select");
    const slotPrefSelect = container.querySelector(".slot-pref-select");
    const slotPreference = slotPrefSelect ? slotPrefSelect.value : "auto";

    let accounts = appData.accounts.filter((a) => accountIds.includes(a.id));
    if (accountSelect && accountSelect.value) {
        accounts = accounts.filter((a) => a.id === parseInt(accountSelect.value, 10));
    }

    const available = countSellableByPreference(accounts, slotPreference);
    const durationMonths = parseInt(container.querySelector(".duration-select").value, 10);
    const quantity = parseInt(container.querySelector(".quantity-input").value, 10);

    if (quantity > available) {
        const prefLabel = slotPreference === "base" ? " de Comodín base" : slotPreference === "extra" ? " de Miembro Extra" : "";
        alert(`⚠️ Solo hay ${available} cupo(s)${prefLabel} disponibles${accountSelect && accountSelect.value ? " en esa cuenta" : ""}`);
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
        slotPreference,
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
        const itemAccounts = appData.accounts.filter((a) => (item.accountIds || []).includes(a.id));
        const extraEstimate = estimateExtrasConsumed(itemAccounts, item.quantity || 1, item.slotPreference);
        const extraWarnHtml = extraEstimate.extraCount > 0
            ? `<div class="extra-cost-warning">➕ Activa ${extraEstimate.extraCount} Miembro${extraEstimate.extraCount > 1 ? "s" : ""} Extra${extraEstimate.extraCostTotal > 0 ? ` (+$${extraEstimate.extraCostTotal.toFixed(0)}/mes costo)` : ""}</div>`
            : "";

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
                    ${extraWarnHtml}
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
        const chosenSlots = pickSellableSlotsAcrossAccounts(accounts, item.quantity, item.slotPreference);

        chosenSlots.forEach(({ account: acc, profile }) => {
            profile.occupied = true;
            profile.clientId = pin;
            profile.expiryDate = endDate.toISOString();

            assignments.push(buildAssignmentForProfile(acc, profile, {
                platform: item.platform,
                deviceType: item.deviceType,
                durationMonths: item.durationMonths,
                durationDays: item.durationDays,
                startDate: startDate.toISOString(),
                expiryDate: endDate.toISOString(),
            }));
        });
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

    const regClient = appData.clients.find((c) => c.pin === pin);
    assignments.forEach((ass, idx) => {
        const isClientPass = isAssignmentClientManagedPassword(ass);
        const canEditCreds = isAssignmentEditableSmartOrExtra(regClient, ass);
        const div = document.createElement("div");
        div.className = "client-result";
        div.innerHTML = `
            <div style="display: flex; justify-content: space-between; align-items: start; gap: 10px;">
                <div>
                    <strong style="font-size: 16px;">${platformIconInline(ass.platform, 20)} ${ass.platform}</strong>
                    ${platformHasSubtypes(ass.platform) ? `<span class="platform-subtype" style="margin-left: 6px;">${ass.deviceType}</span>` : ""}
                    <div style="font-size: 12px; color: var(--text-secondary); margin-top: 4px;">Perfil #${ass.profileNumber} • ${ass.durationMonths} mes${ass.durationMonths > 1 ? "es" : ""}</div>
                </div>
                <div style="display: flex; gap: 6px;">
                    ${canEditCreds ? `<button type="button" class="btn-copy-sm" onclick="openSmartCredsForClientPin('${pin}', ${idx})" title="Configurar otro correo o correo del cliente">🔑 Correo</button>` : ""}
                    <button type="button" class="btn-copy-sm" onclick="copyAssignmentCredentials('${pin}', ${idx})">📋 Copiar</button>
                </div>
            </div>
            <div style="margin-top: 10px; padding-top: 10px; border-top: 1px solid var(--border-subtle); font-size: 13px;">
                ${ass.usesDifferentEmail ? `
                    <div class="alt-email-callout${ass.credentialOwner === "client_email" ? " callout-client" : ""}">
                        ${ass.credentialOwner === "client_email" ? "👤 <strong>Correo del cliente</strong>" : "⚠️ <strong>Usa otro correo</strong>"}
                        ${ass.baseAccountEmail ? ` • Cuenta base: ${ass.baseAccountEmail}` : ""}
                    </div>
                ` : ""}
                <div style="margin-bottom: 4px; font-family: var(--font-mono);">📧 ${ass.accountEmail}</div>
                <div style="margin-bottom: 4px; font-family: var(--font-mono);">🔑 ${isClientPass ? "A cargo del cliente" : (ass.password || "—")}</div>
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
                        ${isSmartSubtype(ass.platform, ass.deviceType) ? (isAssignmentExtraProfile(client, ass)
                            ? `<span class="badge badge-extra" style="font-size: 10px; padding: 2px 7px;">➕ Extra</span>`
                            : `<span class="badge badge-wildcard-base" style="font-size: 10px; padding: 2px 7px;">🔀 Comodín</span>`) : ""}
                    </div>
                    <span class="badge ${assDaysLeft <= 3 ? "badge-danger" : assDaysLeft <= 10 ? "badge-warning" : "badge-success"}">
                        ${formatDaysBadge(assDaysLeft)}
                    </span>
                </div>
                <div class="cred-card-body">
                    ${ass.usesDifferentEmail ? `
                        <div class="alt-email-callout${ass.credentialOwner === "client_email" ? " callout-client" : ""}">
                            ${ass.credentialOwner === "client_email" ? "👤 <strong>Correo propio del cliente</strong>" : "⚠️ <strong>Usa otro correo</strong>"}
                            ${ass.baseAccountEmail ? `<br><span style="opacity: 0.85;">Cuenta base: ${ass.baseAccountEmail}</span>` : ""}
                        </div>
                    ` : ""}
                    <div style="display: flex; justify-content: space-between; margin-bottom: 6px; font-size: 12px; color: var(--text-muted);">
                        <span>👤 Perfil #${ass.profileNumber}</span>
                        <span>${ass.durationMonths || 1} mes${(ass.durationMonths || 1) > 1 ? "es" : ""}</span>
                    </div>
                    <div class="cred-line"><span>📧</span><span style="color: #93c5fd;">${ass.accountEmail}</span></div>
                    <div class="cred-line" style="margin-bottom: 0;"><span>🔑</span><span style="color: #fcd34d;">${isAssignmentClientManagedPassword(ass) ? "A cargo del cliente" : (ass.password || "—")}</span></div>
                </div>
                <div class="cred-card-footer">
                    <span style="color: var(--text-secondary);">⏰ <span class="date-display" style="color: #fcd34d;">${formatDate(ass.expiryDate)}</span></span>
                    <div style="display: flex; gap: 6px; align-items: center;">
                        ${isAssignmentEditableSmartOrExtra(client, ass) ? `
                        <button type="button" class="btn-copy-sm" onclick="event.stopPropagation(); openSmartCredsForClientPin('${client.pin}', ${origIdx})" title="Editar correo y contraseña de este perfil Smart/Extra">
                            🔑
                        </button>
                        ` : ""}
                        <button type="button" class="btn-copy-sm" onclick="event.stopPropagation(); copyAssignmentCredentials('${client.pin}', ${origIdx})">
                            📋 Copiar
                        </button>
                    </div>
                </div>
            </div>
        `;
    }).join("");
}

function formatAssignmentCredentials(ass) {
    const platformLabel = platformHasSubtypes(ass.platform) ? `${ass.platform} (${ass.deviceType})` : ass.platform;
    const isClientPass = isAssignmentClientManagedPassword(ass);
    if (ass.usesDifferentEmail) {
        const note = ass.credentialOwner === "client_email"
            ? "⚠️ Aclaración: se usa el correo del cliente"
            : "⚠️ Aclaración: este perfil Smart usa un correo distinto al principal";
        const passLine = isClientPass
            ? "\nContraseña: A cargo del cliente"
            : `\nContraseña: ${ass.password}`;
        return `${platformLabel}\n${note}\nCorreo: ${ass.accountEmail}${passLine}`;
    }
    return `${platformLabel}\nCorreo: ${ass.accountEmail}\nContraseña: ${isClientPass ? "A cargo del cliente" : ass.password}`;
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
                (c.assignments || []).some((a) =>
                    a.platform.toLowerCase().includes(query) ||
                    (a.accountEmail && a.accountEmail.toLowerCase().includes(query)) ||
                    (a.baseAccountEmail && a.baseAccountEmail.toLowerCase().includes(query))
                )),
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
                releaseProfileSlot(p);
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

        const isSmartAss = isSmartSubtype(ass.platform, ass.deviceType);
        const isExtraAss = isAssignmentExtraProfile(client, ass);
        const actionCols = isSmartAss ? (isExtraAss ? 6 : 5) : 4;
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
                    ${isSmartAss ? (isExtraAss
                        ? `<span class="badge badge-extra" style="margin-left: 6px; font-size: 10px; padding: 2px 7px;">➕ Miembro Extra</span>`
                        : `<span class="badge badge-wildcard-base" style="margin-left: 6px; font-size: 10px; padding: 2px 7px;">🔀 Comodín base</span>`) : ""}
                    <div style="font-size: 12px; color: var(--text-secondary); margin-top: 4px;">
                        Perfil #${ass.profileNumber} • ${ass.durationMonths || 1} mes${(ass.durationMonths || 1) > 1 ? "es" : ""} • Vence: <span class="date-display">${formatDate(ass.expiryDate)}</span>
                    </div>
                    ${ass.usesDifferentEmail ? `
                        <div style="margin-top: 5px; font-size: 11.5px; color: ${ass.credentialOwner === "client_email" ? "#fcd34d" : "#7dd3fc"};">
                            ${ass.credentialOwner === "client_email" ? "👤 Correo cliente" : "⚠️ Otro correo"}: <span style="font-family: var(--font-mono);">${ass.accountEmail}</span>
                            ${ass.baseAccountEmail ? `<span style="color: var(--text-muted);"> (base: ${ass.baseAccountEmail})</span>` : ""}
                        </div>
                    ` : ""}
                </div>
                <div style="text-align: right; flex-shrink: 0;">
                    <span class="badge ${daysLeft <= 3 ? "badge-danger" : daysLeft <= 10 ? "badge-warning" : "badge-success"}">
                        ${formatDaysBadge(daysLeft)}
                    </span>
                </div>
            </div>
            <div style="display: grid; grid-template-columns: repeat(${actionCols <= 4 ? 4 : 3}, 1fr); gap: 7px; margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--border-subtle);">
                <button type="button" onclick="renewEditAssignment(${idx})" class="btn btn-warning" style="padding: 7px 6px; font-size: 11.5px;">
                    🔄 Renovar
                </button>
                <button type="button" onclick="openChangeExpiryDate(${idx})" class="btn btn-primary" style="padding: 7px 6px; font-size: 11.5px;">
                    📅 Fecha
                </button>
                ${isSmartAss ? `
                <button type="button" onclick="openWildcardManagerForClientPin('${client.pin}', ${idx})" class="btn btn-ghost" style="padding: 7px 6px; font-size: 11.5px; border-color: rgba(192, 132, 252, 0.45); color: #d8b4fe;" title="Elegir o intercambiar entre Comodín base y Miembro Extra">
                    🎯 ${isExtraAss ? "A Comodín" : "Comodín"}
                </button>
                ` : ""}
                ${isExtraAss ? `
                <button type="button" onclick="openSmartCredsForAssignment(${idx})" class="btn btn-ghost" style="padding: 7px 6px; font-size: 11.5px; border-color: rgba(56, 189, 248, 0.4); color: #7dd3fc;" title="Editar correo y contraseña de este Miembro Extra">
                    📧 Correo
                </button>
                ` : ""}
                <button type="button" onclick="moveClientAccount(${idx})" class="btn btn-secondary" style="padding: 7px 6px; font-size: 11.5px;">
                    🔀 Mover
                </button>
                <button type="button" onclick="removeEditAssignment(${idx})" class="btn btn-danger" style="padding: 7px 6px; font-size: 11.5px;">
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
    const isHybrid = platformHasSubtypes(ass.platform);

    const sameTypeCandidates = appData.accounts.filter((a) => {
        if (a.platform !== ass.platform) return false;
        if (isHybrid && a.deviceType !== ass.deviceType) return false;
        if (a.email === ass.accountEmail && (!isHybrid || a.deviceType === ass.deviceType)) return false;
        return a.profiles.some(isProfileSellable);
    });

    const otherTypeCandidates = isHybrid
        ? appData.accounts.filter((a) => a.platform === ass.platform && a.deviceType !== ass.deviceType && a.profiles.some(isProfileSellable))
        : [];

    const candidates = [...sameTypeCandidates, ...otherTypeCandidates];

    if (candidates.length === 0) {
        alert("⚠️ No hay otras cuentas de " + ass.platform + " con cupos disponibles.");
        return;
    }

    let msg = "Selecciona la cuenta destino para mover a " + client.name + ":\n\n";
    candidates.forEach((acc, i) => {
        const typeNote = isHybrid
            ? (acc.deviceType !== ass.deviceType ? ` [${acc.deviceType} — cambiar categoría]` : ` [${acc.deviceType}]`)
            : "";
        const baseDisplay = getAccountBaseEmailDisplay(acc);
        msg += `${i + 1}. ${baseDisplay}${typeNote} (${formatAvailableBreakdown([acc])})\n`;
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
    const freeProfile = getSellableProfilesOrdered(targetAccount)[0];
    if (!freeProfile) {
        alert("⚠️ No se encontró un perfil libre en esa cuenta.");
        return;
    }

    const sourceFound = findAssignedProfile(client, ass);
    if (sourceFound) {
        releaseProfileSlot(sourceFound.profile);
    }

    freeProfile.occupied = true;
    freeProfile.clientId = client.pin;
    freeProfile.expiryDate = ass.expiryDate;

    const targetCreds = getEffectiveProfileCredentials(targetAccount, freeProfile);
    ass.accountId = targetAccount.id;
    ass.baseAccountEmail = targetCreds.baseEmail;
    ass.accountEmail = targetCreds.email;
    ass.password = targetCreds.password;
    ass.usesDifferentEmail = targetCreds.usesDifferentEmail;
    ass.credentialOwner = targetCreds.ownerType;
    ass.clientManagesPassword = targetCreds.clientManagesPassword;
    ass.isExtraProfile = !!freeProfile.isExtra;
    ass.profileNumber = freeProfile.number;
    if (isHybrid) ass.deviceType = targetAccount.deviceType;

    saveData().then(() => {
        renderEditCurrentAssignments(client);
        updateAllViews();
        const typeTag = isHybrid ? ` (${targetAccount.deviceType})` : "";
        showNotification(`✅ ${ass.platform}${typeTag} movido a ${targetAccount.email} (Perfil #${freeProfile.number})`, "success");
    });
}

function findAssignedProfile(client, assignment) {
    if (assignment.accountId) {
        const directAcc = appData.accounts.find((a) => a.id === assignment.accountId);
        const directProf = directAcc
            ? directAcc.profiles.find((p) => p.number === assignment.profileNumber && p.clientId === client.pin)
            : null;
        if (directAcc && directProf) return { account: directAcc, profile: directProf };
    }

    const assBaseLower = (assignment.baseAccountEmail || assignment.accountEmail || "").trim().toLowerCase();
    const matchesAccountByEmail = (a) => {
        if (a.platform !== assignment.platform) return false;
        if (platformHasSubtypes(assignment.platform) && a.deviceType !== assignment.deviceType) return false;
        return a.email === assignment.accountEmail || getAccountBaseEmail(a) === assBaseLower;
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

    assignment.accountId = foundAccount.id;
    assignment.baseAccountEmail = getAccountBaseEmailDisplay(foundAccount);
    if (!assignment.usesDifferentEmail && foundAccount.email !== assignment.accountEmail) {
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
        releaseProfileSlot(found.profile);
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

    Object.entries(grouped)
        .sort((a, b) => a[0].localeCompare(b[0], "es", { sensitivity: "base" }))
        .forEach(([, accounts]) => {
        accounts.sort((a, b) => compareAccountsAlphabetically(a.platform, getAccountBaseEmailDisplay(a), b.platform, getAccountBaseEmailDisplay(b)));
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
                <span class="badge badge-success">${formatAvailableBreakdown(accounts)}</span>
            </div>
            ${buildSmartSlotPrefSelectorHtml(accounts, "edit-slot-pref-select", "onSlotPrefChange(this)")}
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
    const container = btn.closest(".edit-pick-card");
    const slotPrefSelect = container.querySelector(".edit-slot-pref-select");
    const slotPreference = slotPrefSelect ? slotPrefSelect.value : "auto";
    const accounts = appData.accounts.filter((a) => accountIds.includes(a.id));
    const available = countSellableByPreference(accounts, slotPreference);
    const durationMonths = parseInt(container.querySelector(".edit-duration-select").value, 10);
    const quantity = parseInt(container.querySelector(".edit-quantity-input").value, 10);

    if (quantity > available) {
        const prefLabel = slotPreference === "base" ? " de Comodín base" : slotPreference === "extra" ? " de Miembro Extra" : "";
        alert(`⚠️ Solo hay ${available} cupo(s)${prefLabel} disponibles`);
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
        slotPreference,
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
            const chosenSlots = pickSellableSlotsAcrossAccounts(accounts, item.quantity, item.slotPreference);

            chosenSlots.forEach(({ account: acc, profile }) => {
                profile.occupied = true;
                profile.clientId = client.pin;
                profile.expiryDate = endDate.toISOString();

                newAssignments.push(buildAssignmentForProfile(acc, profile, {
                    platform: item.platform,
                    deviceType: item.deviceType,
                    durationMonths: item.durationMonths,
                    durationDays: item.durationDays,
                    startDate: startDate.toISOString(),
                    expiryDate: endDate.toISOString(),
                }));
            });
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
        const isClientPass = isAssignmentClientManagedPassword(ass);
        const canEditCreds = origIdx >= 0 && isAssignmentEditableSmartOrExtra(client, ass);
        const div = document.createElement("div");
        div.className = "client-result";
        div.innerHTML = `
            <div style="display: flex; justify-content: space-between; align-items: start; gap: 10px;">
                <div>
                    <strong style="font-size: 16px;">${platformIconInline(ass.platform, 20)} ${ass.platform}</strong>
                    ${platformHasSubtypes(ass.platform) ? `<span class="platform-subtype" style="margin-left: 6px;">${ass.deviceType}</span>` : ""}
                    <div style="font-size: 12px; color: var(--text-secondary); margin-top: 4px;">Perfil #${ass.profileNumber} • ${ass.durationMonths} mes${ass.durationMonths > 1 ? "es" : ""}</div>
                </div>
                <div style="display: flex; gap: 6px;">
                    ${canEditCreds ? `<button type="button" class="btn-copy-sm" onclick="openSmartCredsForClientPin('${pin}', ${origIdx})" title="Configurar otro correo o correo del cliente">🔑 Correo</button>` : ""}
                    ${origIdx >= 0 ? `<button type="button" class="btn-copy-sm" onclick="copyAssignmentCredentials('${pin}', ${origIdx})">📋 Copiar</button>` : ""}
                </div>
            </div>
            <div style="margin-top: 10px; padding-top: 10px; border-top: 1px solid var(--border-subtle); font-size: 13px;">
                ${ass.usesDifferentEmail ? `
                    <div class="alt-email-callout${ass.credentialOwner === "client_email" ? " callout-client" : ""}">
                        ${ass.credentialOwner === "client_email" ? "👤 <strong>Correo del cliente</strong>" : "⚠️ <strong>Usa otro correo</strong>"}
                        ${ass.baseAccountEmail ? ` • Cuenta base: ${ass.baseAccountEmail}` : ""}
                    </div>
                ` : ""}
                <div style="margin-bottom: 4px; font-family: var(--font-mono);">📧 ${ass.accountEmail}</div>
                <div style="margin-bottom: 4px; font-family: var(--font-mono);">🔑 ${isClientPass ? "A cargo del cliente" : (ass.password || "—")}</div>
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
                releaseProfileSlot(p);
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

    Object.entries(grouped)
        .sort((a, b) => a[0].localeCompare(b[0], "es", { sensitivity: "base" }))
        .forEach(([, accounts]) => {
        accounts.sort((a, b) => compareAccountsAlphabetically(a.platform, getAccountBaseEmailDisplay(a), b.platform, getAccountBaseEmailDisplay(b)));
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
                <div style="font-size: 12px; color: var(--text-secondary); margin-top: 2px;">${formatAvailableBreakdown(accounts)}</div>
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
    const { items, renewAssignments, addChecks } = buildRenewalPricingItems(client, months);
    const pricing = evaluatePricing(items, client, false, renewSelectedPromos);
    renewalCostPreview = pricing.grandTotal;

    let renewExtrasCount = 0;
    let renewExtrasCost = 0;
    addChecks.forEach((chk) => {
        const ids = (chk.dataset.accountIds || "").split(",").filter(Boolean).map(Number);
        const qtyInput = chk.closest(".renew-item-row").querySelector(".renew-add-qty");
        const qty = parseInt(qtyInput.value, 10) || 1;
        const accs = appData.accounts.filter((a) => ids.includes(a.id));
        const est = estimateExtrasConsumed(accs, qty);
        renewExtrasCount += est.extraCount;
        renewExtrasCost += est.extraCostTotal;
    });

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
        ${renewExtrasCount > 0 ? `<div class="extra-cost-warning" style="margin-top: 10px;">➕ Esta operación activa ${renewExtrasCount} Miembro${renewExtrasCount > 1 ? "s" : ""} Extra${renewExtrasCost > 0 ? ` (+$${renewExtrasCost.toFixed(0)}/mes costo)` : ""}</div>` : ""}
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
        const chosenSlots = pickSellableSlotsAcrossAccounts(item.accounts, item.qty);
        chosenSlots.forEach(({ account, profile }) => {
            profile.occupied = true;
            profile.clientId = client.pin;
            profile.expiryDate = newEnd.toISOString();

            client.assignments.push(buildAssignmentForProfile(account, profile, {
                platform: item.platform,
                deviceType: item.deviceType,
                durationMonths: months,
                durationDays,
                startDate: baseDate.toISOString(),
                expiryDate: newEnd.toISOString(),
            }));
            newlyAddedPlatforms.push(item.platform);
        });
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
            summary[key] = {
                total: 0,
                available: 0,
                availableBase: 0,
                availableExtra: 0,
                totalExtras: 0,
                occupiedExtras: 0,
                occupied: 0,
                blocked: 0,
                config: getPlatformConfig(acc.platform),
                platform: acc.platform,
            };
        }
        summary[key].total += acc.profiles.length;
        summary[key].occupiedExtras += getAccountOccupiedExtras(acc);
        acc.profiles.forEach((p) => {
            if (p.isExtra) {
                summary[key].totalExtras++;
            }
            if (p.occupied) summary[key].occupied++;
            else if (p.blocked) summary[key].blocked++;
            else {
                summary[key].available++;
                if (p.isExtra) summary[key].availableExtra++;
                else summary[key].availableBase++;
            }
        });
    });

    Object.entries(summary)
        .sort((a, b) => a[0].localeCompare(b[0], "es", { sensitivity: "base" }))
        .forEach(([key, data]) => {
        const pct = data.total > 0 ? Math.round((data.occupied / data.total) * 100) : 0;
        const extraSub = data.totalExtras > 0
            ? ` (${data.availableBase} base • ${data.availableExtra} ➕ extra)`
            : "";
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
                <div style="color: var(--text-secondary); font-size: 12px;">disponibles de ${data.total}${extraSub}</div>
            </div>
            <div style="height: 6px; background: rgba(255,255,255,0.06); border-radius: 999px; overflow: hidden; margin: 10px 0;">
                <div style="height: 100%; width: ${pct}%; background: linear-gradient(90deg, var(--accent-primary), var(--accent-danger)); border-radius: 999px;"></div>
            </div>
            <div style="text-align: center; font-size: 12px; color: var(--text-muted);">
                Ocupados: ${data.occupied} (${pct}%)${data.occupiedExtras > 0 ? ` • ➕ ${data.occupiedExtras} extra${data.occupiedExtras > 1 ? "s" : ""}` : ""}${data.blocked > 0 ? ` • 🔒 Sin vender: ${data.blocked}` : ""}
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
                const acc = appData.accounts.find((a) => {
                    if (ass.accountId && a.id === ass.accountId) return true;
                    if (a.platform !== ass.platform) return false;
                    if (platformHasSubtypes(a.platform) && a.deviceType !== ass.deviceType) return false;
                    const assBase = (ass.baseAccountEmail || ass.accountEmail || "").trim().toLowerCase();
                    return a.email === ass.accountEmail || getAccountBaseEmail(a) === assBase;
                });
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
        platformCosts[acc.platform] += getAccountMonthlyCost(acc);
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
            const baseDisplay = getAccountBaseEmailDisplay(acc);
            if (!subtypeAccountsByPlatform[acc.platform]) subtypeAccountsByPlatform[acc.platform] = {};
            if (!subtypeAccountsByPlatform[acc.platform][baseDisplay]) subtypeAccountsByPlatform[acc.platform][baseDisplay] = [];
            subtypeAccountsByPlatform[acc.platform][baseDisplay].push(acc);
        } else {
            otherAccounts.push(acc);
        }
    });

    Object.entries(subtypeAccountsByPlatform)
        .sort((a, b) => a[0].localeCompare(b[0], "es", { sensitivity: "base" }))
        .forEach(([platform, byEmail]) => {
        const platformGroup = document.createElement("optgroup");
        platformGroup.label = `${getPlatformConfig(platform).icon} ${platform} (por cuenta de correo)`;
        Object.entries(byEmail)
            .sort((a, b) => a[0].localeCompare(b[0], "es", { sensitivity: "base" }))
            .forEach(([email, accounts]) => {
            const totalCost = accounts.reduce((sum, a) => sum + getAccountMonthlyCost(a), 0);
            const extrasActive = accounts.reduce((sum, a) => sum + getAccountOccupiedExtras(a), 0);
            const types = accounts.map((a) => a.deviceType).join(" + ");
            const option = document.createElement("option");
            option.value = accounts[0].id;
            option.dataset.subtypeGroup = JSON.stringify(accounts.map((a) => a.id));
            option.dataset.amount = totalCost.toFixed(2);
            option.textContent = `${email} (${types}${extrasActive > 0 ? `, +${extrasActive} extra` : ""}) - $${totalCost.toFixed(2)}/mes`;
            platformGroup.appendChild(option);
        });
        select.appendChild(platformGroup);
    });

    if (otherAccounts.length > 0) {
        otherAccounts.sort((a, b) => compareAccountsAlphabetically(a.platform, a.email, b.platform, b.email));
        const otherGroup = document.createElement("optgroup");
        otherGroup.label = "📺 Otras Plataformas";
        otherAccounts.forEach((acc) => {
            const realCost = getAccountMonthlyCost(acc);
            const option = document.createElement("option");
            option.value = acc.id;
            option.dataset.amount = realCost.toFixed(2);
            option.textContent = `${acc.platform} - ${acc.email} ($${realCost.toFixed(2)}/mes)`;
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

    const billEntries = [];
    Object.entries(subtypeAccountsByPlatform).forEach(([platform, byEmail]) => {
        Object.entries(byEmail).forEach(([email, accounts]) => {
            const totalCost = accounts.reduce((s, a) => s + getAccountMonthlyCost(a), 0);
            const extrasActive = accounts.reduce((s, a) => s + getAccountOccupiedExtras(a), 0);
            const earliest = accounts.reduce((best, a) =>
                getDaysRemaining(a.nextPayment) < getDaysRemaining(best.nextPayment) ? a : best
            );
            billEntries.push({
                ids: accounts.map((a) => a.id),
                platform,
                email,
                subtitle: accounts.map((a) => a.deviceType).join(" + "),
                totalCost,
                extrasActive,
                nextPayment: earliest.nextPayment,
                daysLeft: getDaysRemaining(earliest.nextPayment),
            });
        });
    });

    otherAccounts.forEach((acc) => {
        billEntries.push({
            ids: [acc.id],
            platform: acc.platform,
            email: acc.email,
            subtitle: "",
            totalCost: getAccountMonthlyCost(acc),
            extrasActive: 0,
            nextPayment: acc.nextPayment,
            daysLeft: getDaysRemaining(acc.nextPayment),
        });
    });

    const nextPayments = billEntries
        .sort((a, b) => a.daysLeft - b.daysLeft)
        .slice(0, 6);

    if (nextPayments.length > 0) {
        upcoming.innerHTML = "";
        nextPayments.forEach((bill) => {
            const borderColor = bill.daysLeft <= 3 ? "var(--accent-danger)" : bill.daysLeft <= 7 ? "var(--warning)" : "var(--accent-primary)";
            const div = document.createElement("div");
            div.style.cssText = `padding: 12px 14px; background: var(--bg-secondary); border-radius: 10px; margin-bottom: 9px; font-size: 12.5px; border: 1px solid var(--border-subtle); border-left: 3px solid ${borderColor};`;
            div.innerHTML = `
                <div style="display: flex; justify-content: space-between; gap: 8px;">
                    <span style="font-weight: 600;">${platformIconInline(bill.platform, 15)} ${bill.platform}${bill.subtitle ? ` <small style="color: var(--text-muted);">(${bill.subtitle})</small>` : ""}</span>
                    <span style="color: ${borderColor}; font-weight: 700; font-family: var(--font-mono);">
                        ${formatDaysBadge(bill.daysLeft)}
                    </span>
                </div>
                <div style="font-size: 11px; color: var(--text-muted); margin-top: 2px;">${bill.email}</div>
                <div style="color: var(--text-secondary); margin-top: 6px; display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap;">
                    <span>
                        <strong style="font-family: var(--font-mono);">$${bill.totalCost.toFixed(2)}</strong>
                        ${bill.extrasActive > 0 ? `<small style="color: #fcd34d;">(+${bill.extrasActive} extra)</small>` : ""}
                        • <span class="date-display">${formatDate(bill.nextPayment)}</span>
                    </span>
                    <button type="button" class="btn btn-danger" onclick="quickPayAccount([${bill.ids.join(",")}])" style="padding: 5px 10px; font-size: 11px; white-space: nowrap;">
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

function onPaymentAccountChange() {
    const select = document.getElementById("paymentAccount");
    const amountInput = document.getElementById("paymentAmount");
    if (!select || !amountInput) return;
    const opt = select.options[select.selectedIndex];
    if (opt && opt.dataset.amount) {
        amountInput.value = opt.dataset.amount;
    }
}

function quickPayAccount(accountIds) {
    const ids = Array.isArray(accountIds) ? accountIds : [accountIds];
    const accounts = appData.accounts.filter((a) => ids.includes(a.id));
    if (accounts.length === 0) return;

    const first = accounts[0];
    const totalCost = accounts.reduce((s, a) => s + getAccountMonthlyCost(a), 0);
    const extrasActive = accounts.reduce((s, a) => s + getAccountOccupiedExtras(a), 0);
    const label = `${first.platform} — ${first.email}${extrasActive > 0 ? ` (incluye ${extrasActive} extra${extrasActive > 1 ? "s" : ""})` : ""}`;
    const amountStr = prompt(`💳 Registrar pago de:\n${label}\n\nMonto a pagar:`, totalCost.toFixed(2));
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
        accountId: first.id,
        platform: first.platform,
        email: first.email,
        amount,
        date: dateStr,
        nextPayment,
    });
    accounts.forEach((acc) => {
        acc.nextPayment = nextPayment;
    });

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
    const nextPaymentStr = toLocalDateInputValue(calculateExpiryDate(parseLocalDate(date), 1));

    const targetAccounts = appData.accounts.filter((a) => accountIds.includes(a.id));
    if (targetAccounts.length === 0) return;

    appData.payments.push({
        id: Date.now(),
        accountId: targetAccounts[0].id,
        platform: targetAccounts[0].platform,
        email: targetAccounts[0].email,
        amount,
        date,
        nextPayment: nextPaymentStr,
    });

    targetAccounts.forEach((account) => {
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
