const aquarium = document.getElementById('aquarium');
const gameShell = document.getElementById('game-shell');
const authScreen = document.getElementById('auth-screen');
const authForm = document.getElementById('auth-form');
const authUsernameInput = document.getElementById('auth-username');
const authPasswordInput = document.getElementById('auth-password');
const authSubmitButton = document.getElementById('auth-submit');
const authError = document.getElementById('auth-error');
const authTabs = document.querySelectorAll('[data-auth-mode]');
const currentUserEl = document.getElementById('current-user');
const userInitialEl = document.getElementById('user-initial');
const logoutButton = document.getElementById('logout-button');
const classForm = document.getElementById('class-form');
const classSelect = document.getElementById('class-select');
const classNameInput = document.getElementById('class-name');
const memberSelect = document.getElementById('member-select');
const viewMemberButton = document.getElementById('view-member-button');
const returnOwnButton = document.getElementById('return-own-button');
const aquariumTitle = document.getElementById('aquarium-title');
const viewStatus = document.getElementById('view-status');
const fishForm = document.getElementById('fish-form');
const fishNameInput = document.getElementById('fish-name');
const fishTypeInput = document.getElementById('fish-type');
const studentListEl = document.getElementById('student-list');
const waitingOnly = document.getElementById('waiting-only');
const studentEmpty = document.getElementById('student-empty');
const classGoalEl = document.getElementById('class-goal');
const fishCountEl = document.getElementById('fish-count');
const largestFishEl = document.getElementById('largest-fish');
const statusTextEl = document.getElementById('status-text');

const ACCOUNTS_KEY = 'aquarium.accounts.v1';
const DEFAULT_CLASS_ID = 'default';
const fishList = [];
let ownState = {};
let visitState = {};
let members = new Map();
let revision = 0;
let dirty = false;
let pendingSave = null;
let conflict = false;
let visitRequest = 0;
const HUNGER_LIMIT_MS = 10 * 60 * 1000;
const STARVE_DEATH_MS = 24 * 60 * 60 * 1000;
const MAX_SIZE = 1.5;
const DAY_MS = 24 * 60 * 60 * 1000;
const BASE_GROWTH_DAYS = 7;
const GROWTH_DAYS_STEP = 3;
const BASE_GROWTH_AMOUNT = 0.06;
const GROWTH_ANIMATION_SPEED = 0.0008;
const AQUARIUM_THEMES = ['starfish', 'rocky', 'coral', 'planted'];

let authMode = 'login';
let currentUser = null;
let viewedUser = null;
let currentClassId = DEFAULT_CLASS_ID;
let previousFrame = performance.now();
let lastHudUpdate = 0;
let lastSaveAt = 0;

const FISH_TYPES = {
  goldfish: { name: 'Japon Balığı', image: 'assets/goldfish.png', width: 178, ratio: 1.5, tailStart: '62%', mouth: ['8%', '51%', '4%'] },
  angelfish: { name: 'Melek Balığı', image: 'assets/angelfish.png', width: 132, ratio: 1.07, tailStart: '72%', mouth: ['8%', '43%', '4%'] },
  betta: { name: 'Beta', image: 'assets/betta.png', width: 186, ratio: 1.5, tailStart: '59%', mouth: ['4%', '49%', '4%'] },
  guppy: { name: 'Lepistes', image: 'assets/guppy.png', width: 142, ratio: 1.5, tailStart: '58%', mouth: ['5%', '50%', '3.5%'] },
};

const storageWarning = document.getElementById('storage-warning');
const aquariumError = document.getElementById('aquarium-error');

async function api(path, payload) {
  const response = await fetch('/api/' + path, payload === undefined ? {} : {
    method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(payload),
  });
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error), {status: response.status});
  return data;
}

function storageGet(key) {
  const state = viewedUser && !isViewingOwnAquarium() ? visitState : ownState;
  return Object.hasOwn(state, key) ? state[key] : null;
}

function storageSet(key, value) {
  if (ownState[key] === value) return;
  ownState[key] = value;
  dirty = true;
}

function flushChanges() {
  if (pendingSave) return pendingSave;
  if (conflict) return Promise.resolve(false);
  pendingSave = (async () => {
    try {
      while (dirty) {
        dirty = false;
        const saved = await api('state', {revision, state: ownState});
        revision = saved.revision;
      }
      storageWarning.hidden = true;
      return true;
    } catch (error) {
      dirty = true;
      conflict = error.status === 409;
      storageWarning.textContent = error.message || 'Sunucu kaydı tamamlanamadı.';
      storageWarning.hidden = false;
      return false;
    }
  })().finally(() => { pendingSave = null; });
  return pendingSave;
}

function createId() {
  try {
    if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  } catch (error) {
    // Local file previews can restrict secure crypto APIs.
  }
  return `fish-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function normalizeUsername(username) {
  return username.trim().toLocaleLowerCase('tr-TR');
}

function simpleHash(value) {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `local-${(hash >>> 0).toString(16)}`;
}

async function hashPassword(password) {
  try {
    if (globalThis.crypto?.subtle) {
      const data = new TextEncoder().encode(password);
      const digest = await globalThis.crypto.subtle.digest('SHA-256', data);
      return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
    }
  } catch (error) {
    // The fallback keeps local previews functional when SubtleCrypto is unavailable.
  }
  return simpleHash(password);
}

async function importLegacyState(userKey, password) {
  const raw = localStorage.getItem(ACCOUNTS_KEY);
  if (!raw) return;
  const account = JSON.parse(raw)?.[userKey];
  if (!account || (account.passwordHash !== await hashPassword(password) &&
      account.passwordHash !== simpleHash(password))) return;
  if (!window.confirm('Bu tarayıcıdaki eski sınıflarınızı PostgreSQL hesabınıza aktarmak ister misiniz?')) return;
  const classKey = classroomListKey(userKey);
  const classes = JSON.parse(localStorage.getItem(classKey) || '[]');
  const keys = [classKey, selectedClassKey(userKey), legacyAquariumStorageKey(userKey),
    aquariumStorageKey(userKey), ...classes.map(item => aquariumStorageKey(userKey, item.id))];
  for (const key of keys) {
    const value = localStorage.getItem(key);
    if (value !== null) storageSet(key, value);
  }
}

function classroomListKey(userKey) {
  return `aquarium.classes.${encodeURIComponent(userKey)}.v1`;
}

function selectedClassKey(userKey) {
  return `aquarium.selectedClass.${encodeURIComponent(userKey)}.v1`;
}

function aquariumStorageKey(userKey, classId = DEFAULT_CLASS_ID) {
  return `aquarium.user.${encodeURIComponent(userKey)}.class.${encodeURIComponent(classId)}.v1`;
}

function legacyAquariumStorageKey(userKey) {
  return `aquarium.user.${encodeURIComponent(userKey)}.v1`;
}

function normalizeClassName(name) {
  return name.trim().replace(/\s+/g, ' ');
}

function createClassId(name) {
  return `class-${normalizeUsername(name)}-${Math.random().toString(16).slice(2, 8)}`;
}

function getThemeForClassroom(classroom, index = 0) {
  const normalizedName = normalizeClassName(classroom.name || '').toLocaleLowerCase('tr-TR');
  if (/^3\s*[/.\-]?[a-zçğıöşü]?/.test(normalizedName)) return 'starfish';
  if (/^4\s*[/.\-]?[a-zçğıöşü]?/.test(normalizedName)) return 'rocky';
  return classroom.theme || AQUARIUM_THEMES[index % AQUARIUM_THEMES.length];
}

function getClassrooms(userKey) {
  try {
    const parsed = JSON.parse(storageGet(classroomListKey(userKey)) || '[]');
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed.map((classroom, index) => ({ ...classroom, theme: getThemeForClassroom(classroom, index) }));
    }
  } catch (error) {
    // Fall through to the default classroom.
  }
  return [{ id: DEFAULT_CLASS_ID, name: '3/A Sınıfı', theme: 'starfish' }];
}

function saveClassrooms(userKey, classrooms) {
  storageSet(classroomListKey(userKey), JSON.stringify(classrooms));
}

function getCurrentClassroom() {
  return getClassrooms(viewedUser?.key || currentUser?.key || '').find((classroom) => classroom.id === currentClassId)
    || { id: DEFAULT_CLASS_ID, name: '3/A Sınıfı', theme: 'starfish' };
}

function applyClassroomTheme() {
  aquarium.dataset.theme = getCurrentClassroom().theme || 'classic';
}

function refreshClassrooms(userKey = currentUser.key) {
  if (!currentUser) return;
  const classrooms = getClassrooms(userKey);
  if (!classrooms.some((classroom) => classroom.id === currentClassId)) currentClassId = classrooms[0].id;
  classSelect.replaceChildren();
  classrooms.forEach((classroom) => {
    const option = document.createElement('option');
    option.value = classroom.id;
    option.textContent = classroom.name;
    classSelect.appendChild(option);
  });
  classSelect.value = currentClassId;
}

function setAuthMode(mode) {
  authMode = mode;
  authTabs.forEach((tab) => tab.classList.toggle('active', tab.dataset.authMode === mode));
  authSubmitButton.textContent = mode === 'login' ? 'Giriş Yap' : 'Üyelik Oluştur';
  authPasswordInput.autocomplete = mode === 'login' ? 'current-password' : 'new-password';
  authError.textContent = '';
}

function clearAquarium() {
  studentListEl.replaceChildren();
  fishList.splice(0).forEach((fish) => fish.element?.remove());
  updateHud();
}

function serializeFish(fish) {
  return {
    id: fish.id,
    name: fish.name,
    typeKey: fish.typeKey,
    size: fish.size,
    targetSize: fish.targetSize,
    growthLevel: fish.growthLevel,
    dailyFeedStreak: fish.dailyFeedStreak,
    lastGrowthFeedDay: fish.lastGrowthFeedDay,
    completedTasks: fish.completedTasks,
    assignedTasks: fish.assignedTasks ?? [],
    health: fish.health,
    lastFedAt: fish.lastFedAt,
    x: fish.x,
    y: fish.y,
    direction: fish.direction,
    speed: fish.speed,
    verticalSpeed: fish.verticalSpeed,
    phase: fish.phase,
    alive: fish.alive,
  };
}

function getStudentLabel(fish) {
  return fish.name;
}

function getDayKey(time = Date.now()) {
  return Math.floor(time / DAY_MS);
}

function getGrowthDaysNeeded(fish) {
  return BASE_GROWTH_DAYS + fish.growthLevel * GROWTH_DAYS_STEP;
}

function getGrowthAmount(fish) {
  return Math.max(0.022, BASE_GROWTH_AMOUNT - fish.growthLevel * 0.006);
}

function getTaskDayKey() {
  return String(getDayKey());
}

function saveCurrentAquarium() {
  if (!currentUser || viewedUser?.key !== currentUser.key || !aquariumError.hidden) return;
  storageSet(aquariumStorageKey(currentUser.key, currentClassId), JSON.stringify(fishList.map(serializeFish)));
  storageSet(selectedClassKey(currentUser.key), currentClassId);
  void flushChanges();
}

function isViewingOwnAquarium() {
  return Boolean(currentUser && viewedUser?.key === currentUser.key);
}

function setOwnerControlsEnabled(enabled) {
  fishForm.querySelectorAll('input, select, button').forEach((control) => {
    control.disabled = !enabled;
  });
  classForm.querySelectorAll('input, select, button').forEach((control) => {
    control.disabled = !enabled;
  });
  returnOwnButton.hidden = enabled;
}

function refreshMemberList() {
  const otherMembers = [...members].filter(([key]) => key !== currentUser?.key);
  memberSelect.replaceChildren();

  if (otherMembers.length === 0) {
    const option = document.createElement('option');
    option.value = '';
    option.textContent = 'Henüz başka üye yok';
    memberSelect.appendChild(option);
    memberSelect.disabled = true;
    viewMemberButton.disabled = true;
    return;
  }

  otherMembers.forEach(([key, account]) => {
    const option = document.createElement('option');
    option.value = key;
    option.textContent = account.displayName;
    memberSelect.appendChild(option);
  });
  memberSelect.disabled = false;
  viewMemberButton.disabled = false;
}

function updateHud() {
  const alive = fishList.filter((fish) => fish.alive);
  const largest = alive.reduce((max, fish) => Math.max(max, fish.size), 0);
  const fedToday = alive.filter((fish) => fish.lastGrowthFeedDay === getDayKey()).length;
  fishCountEl.textContent = String(alive.length);
  largestFishEl.textContent = `${Math.round(largest * 10)} cm`;
  statusTextEl.textContent = alive.length === 0 ? 'Liste boş' : fedToday === alive.length ? 'Bugün tamam' : `${fedToday} öğrenci yemledi`;
  classGoalEl.textContent = `${fedToday}/${alive.length}`;
  renderStudentList();
}

function createFish(name, selectedType, startPosition, savedData = null, persist = true) {
  const typeKey = FISH_TYPES[selectedType] ? selectedType : 'goldfish';
  const initialSize = savedData?.size ?? 0.72 + Math.random() * 0.26;
  const fish = {
    id: savedData?.id || createId(),
    name,
    typeKey,
    size: initialSize,
    targetSize: savedData?.targetSize ?? initialSize,
    growthLevel: savedData?.growthLevel ?? 0,
    dailyFeedStreak: savedData?.dailyFeedStreak ?? 0,
    lastGrowthFeedDay: savedData?.lastGrowthFeedDay ?? null,
    completedTasks: savedData?.completedTasks ?? {},
    rewardGlowUntil: 0,
    health: savedData?.health ?? 100,
    lastFedAt: savedData?.lastFedAt ?? Date.now(),
    x: savedData?.x ?? startPosition?.x ?? 18 + Math.random() * 64,
    y: savedData?.y ?? startPosition?.y ?? 18 + Math.random() * 48,
    direction: savedData?.direction ?? (Math.random() > 0.5 ? 1 : -1),
    speed: savedData?.speed ?? 2.1 + Math.random() * 2.3,
    verticalSpeed: savedData?.verticalSpeed ?? -0.7 + Math.random() * 1.4,
    phase: savedData?.phase ?? Math.random() * Math.PI * 2,
    nextTurn: performance.now() + 3500 + Math.random() * 5500,
    targetFoodId: null,
    alive: true,
    element: null,
  };

  fish.targetSize = Math.max(fish.size, Math.min(MAX_SIZE, fish.targetSize));

  if (Date.now() - fish.lastFedAt > STARVE_DEATH_MS) {
    fish.health = Math.max(18, fish.health - 35);
  }

  fishList.push(fish);
  buildFishElement(fish);
  updateHud();
  if (persist) saveCurrentAquarium();
}

function buildFishElement(fish) {
  const type = FISH_TYPES[fish.typeKey];
  const element = document.createElement('div');
  element.className = `fish ${fish.typeKey}`;
  element.dataset.fishId = fish.id;
  element.style.setProperty('--tail-start', type.tailStart);
  element.style.setProperty('--mouth-x', type.mouth[0]);
  element.style.setProperty('--mouth-y', type.mouth[1]);
  element.style.setProperty('--mouth-width', type.mouth[2]);

  const createImageLayer = (className, alt = '') => {
    const image = document.createElement('img');
    image.className = `fish-image-layer ${className}`;
    image.src = type.image;
    image.alt = alt;
    image.draggable = false;
    return image;
  };

  const bodyImage = createImageLayer('fish-body-image', type.name);
  const tailImage = createImageLayer('fish-tail-image');
  const finImage = createImageLayer('fish-fin-image');
  const mouth = document.createElement('span');
  mouth.className = 'fish-mouth';
  const name = document.createElement('div');
  name.className = 'fish-name';
  name.textContent = `${getStudentLabel(fish)} · ${type.name}`;
  const status = document.createElement('div');
  status.className = 'fish-status';
  const bar = document.createElement('span');
  bar.className = 'fish-status-bar';
  status.appendChild(bar);
  element.append(bodyImage, tailImage, finImage, mouth, name, status);
  aquarium.appendChild(element);
  fish.element = element;
  renderFish(fish, performance.now());
}

function renderFish(fish, now) {
  const type = FISH_TYPES[fish.typeKey];
  const width = type.width * fish.size;
  const height = width / type.ratio;
  const sway = Math.sin(now / 850 + fish.phase) * 1.4;
  const facing = fish.direction > 0 ? -1 : 1;
  fish.element.style.width = `${width}px`;
  fish.element.style.height = `${height}px`;
  fish.element.style.left = `${fish.x}%`;
  fish.element.style.top = `${fish.y}%`;
  fish.element.style.transform = `translate(-50%, -50%) scaleX(${facing}) rotate(${sway * fish.direction}deg)`;
  fish.element.classList.toggle('facing-right', fish.direction > 0);
  fish.element.classList.toggle('dead', !fish.alive);
  fish.element.classList.toggle('rewarded', now < fish.rewardGlowUntil);
  fish.element.querySelector('.fish-status-bar').style.width = `${fish.health}%`;
}

function seedAquarium() {
  createFish('Ayşe', 'goldfish', { x: 72, y: 20 }, null, false);
  createFish('Mert', 'angelfish', { x: 27, y: 39 }, null, false);
  createFish('Zeynep', 'guppy', { x: 68, y: 57 }, null, false);
  saveCurrentAquarium();
}

function loadAquarium(owner) {
  clearAquarium();
  aquariumError.hidden = true;
  let savedFish;
  try {
    const saved = storageGet(aquariumStorageKey(owner.key, currentClassId), true)
      ?? (currentClassId === DEFAULT_CLASS_ID ? storageGet(legacyAquariumStorageKey(owner.key), true) : null);
    if (saved === null) {
      if (owner.key === currentUser.key && currentClassId === DEFAULT_CLASS_ID) seedAquarium();
      return;
    }
    savedFish = JSON.parse(saved);
    if (!Array.isArray(savedFish) || !savedFish.every((data) =>
      typeof data?.name === 'string' && data.name && Object.hasOwn(FISH_TYPES, data.typeKey))) {
      throw new Error('Geçersiz akvaryum kaydı');
    }
  } catch {
    aquariumError.hidden = false;
    fishForm.querySelectorAll('input, select, button').forEach((control) => { control.disabled = true; });
    return;
  }

  savedFish.forEach((data) => {
    createFish(data.name, data.typeKey, null, data, false);
  });
  saveCurrentAquarium();
}

function showAquarium(owner) {
  if (isViewingOwnAquarium()) saveCurrentAquarium();
  viewedUser = owner;
  const isOwn = owner.key === currentUser.key;
  currentClassId = storageGet(selectedClassKey(owner.key)) || DEFAULT_CLASS_ID;
  refreshClassrooms(owner.key);
  const classroom = getCurrentClassroom();
  applyClassroomTheme();
  aquariumTitle.textContent = isOwn ? `${classroom.name} Akvaryumu` : `${owner.displayName} · ${classroom.name}`;
  viewStatus.classList.toggle('visiting', !isOwn);
  viewStatus.lastChild.textContent = isOwn ? ` ${classroom.name}` : ' Ziyaret görünümü';
  setOwnerControlsEnabled(isOwn);
  loadAquarium(owner);
  previousFrame = performance.now();
}

function showOwnAquarium() {
  if (!currentUser) return;
  showAquarium(currentUser);
}

function switchClassroom(classId) {
  if (!currentUser || !isViewingOwnAquarium()) return;
  saveCurrentAquarium();
  currentClassId = classId || DEFAULT_CLASS_ID;
  storageSet(selectedClassKey(currentUser.key), currentClassId);
  refreshClassrooms();
  viewedUser = currentUser;
  const classroom = getCurrentClassroom();
  applyClassroomTheme();
  aquariumTitle.textContent = `${classroom.name} Akvaryumu`;
  viewStatus.classList.remove('visiting');
  viewStatus.lastChild.textContent = ` ${classroom.name}`;
  setOwnerControlsEnabled(true);
  loadAquarium(currentUser);
  void flushChanges();
  previousFrame = performance.now();
}

function enterApp(userKey, displayName) {
  currentUser = { key: userKey, displayName };
  currentClassId = storageGet(selectedClassKey(userKey)) || DEFAULT_CLASS_ID;
  currentUserEl.textContent = displayName;
  userInitialEl.textContent = displayName.charAt(0).toLocaleUpperCase('tr-TR');
  authScreen.classList.add('is-hidden');
  gameShell.classList.remove('is-hidden');
  refreshClassrooms();
  refreshMemberList();
  showOwnAquarium();
}

async function logout() {
  ++visitRequest;
  saveCurrentAquarium();
  if (!await flushChanges() && !window.confirm('Kaydedilemeyen değişiklikler var. Yine de çıkılsın mı?')) return;
  try { await api('logout', {}); }
  catch { storageWarning.textContent = 'Çıkış tamamlanamadı.'; storageWarning.hidden = false; return; }
  clearAquarium();
  currentUser = null;
  viewedUser = null;
  currentClassId = DEFAULT_CLASS_ID;
  dirty = false;
  conflict = false;
  ownState = {};
  visitState = {};
  storageWarning.hidden = true;
  gameShell.classList.add('is-hidden');
  authScreen.classList.remove('is-hidden');
  authPasswordInput.value = '';
  authError.textContent = '';
  authUsernameInput.focus();
}

function updateFishGrowth(fish, delta) {
  if (fish.size >= fish.targetSize) return;
  fish.size = Math.min(fish.targetSize, fish.size + GROWTH_ANIMATION_SPEED * delta);
}

function getStudentStatus(fish) {
  if (fish.lastGrowthFeedDay === getDayKey()) return 'Bugün yemlendi';
  if (fish.health < 45) return 'İlgi bekliyor';
  return 'Bugün bekliyor';
}

function createStudentRow(fish) {
  const item = document.createElement('div');
  item.className = 'student-item';
  item.dataset.fishId = fish.id;
  const name = document.createElement('strong');
  name.textContent = getStudentLabel(fish);
  const meta = document.createElement('span');
  const progress = document.createElement('small');
  item.append(name, meta, progress);
  if (isViewingOwnAquarium()) {
    const taskSelect = document.createElement('select');
    taskSelect.className = 'task-assignment';
    [['reading','Kitap oku'],['homework','Ödevini yap'],['review','Konu tekrarı']].forEach(([key,label]) => {
      const option = document.createElement('option'); option.value = key; option.textContent = label; taskSelect.append(option);
    });
    const assign = document.createElement('button'); assign.type = 'button'; assign.textContent = 'Görev ata';
    const taskStatus = document.createElement('small'); taskStatus.className = 'task-status';
    assign.addEventListener('click', async () => {
      assign.disabled = true;
      try {
        saveCurrentAquarium();
        if (!await flushChanges()) throw new Error('Kayıt tamamlanamadı.');
        const result = await api('assign-task', {classId:currentClassId,fishId:fish.id,task:taskSelect.value});
        taskStatus.textContent = result.message;
      } catch(error) { taskStatus.textContent = error.message; }
      finally { assign.disabled = false; }
    });
    item.append(taskSelect, assign, taskStatus);
  }
  if (isViewingOwnAquarium()) {
    const issueCode = document.createElement('button');
    issueCode.type = 'button';
    issueCode.className = 'issue-code';
    issueCode.textContent = 'Giriş kodu oluştur';
    const output = document.createElement('output');
    issueCode.addEventListener('click', async () => {
      const classId = currentClassId;
      issueCode.disabled = true;
      try {
        saveCurrentAquarium();
        if (!await flushChanges()) throw new Error('Önce sınıf kaydı tamamlanmalı.');
        if (!item.isConnected) return;
        const result = await api('student-code', {classId, fishId: fish.id});
        output.textContent = result.code;
        issueCode.textContent = 'Kodu yenile';
      } catch (error) {
        output.textContent = error.message;
      } finally {
        issueCode.disabled = false;
      }
    });
    item.append(issueCode, output);
  }
  studentListEl.appendChild(item);
  return {item, meta, progress};
}

function setText(element, value) {
  if (element.textContent !== value) element.textContent = value;
}

function updateStudentRow(fish, today) {
  const row = fish.row ??= createStudentRow(fish);
  const fed = fish.lastGrowthFeedDay === today;
  const hidden = waitingOnly.checked && (fed || !fish.alive);
  if (row.item.hidden !== hidden) row.item.hidden = hidden;
  if (hidden) return false;

  const status = getStudentStatus(fish);
  setText(row.meta, FISH_TYPES[fish.typeKey].name + ' · ' + status);
  const days = getGrowthDaysNeeded(fish);
  setText(row.progress, 'Büyüme: ' + Math.min(fish.dailyFeedStreak, days) + '/' + days + ' gün');
  return true;
}

function renderStudentList() {
  const today = getDayKey();
  let visible = 0;
  for (const fish of fishList) {
    if (updateStudentRow(fish, today)) visible++;
  }
  studentEmpty.hidden = visible > 0;
  if (!visible) setText(studentEmpty, fishList.length ? 'Bugün yem bekleyen öğrenci kalmadı.' : 'Bu sınıfta henüz öğrenci yok.');
}

function swimFish(fish, now, delta) {
  if (now > fish.nextTurn) {
    if (Math.random() > 0.55) fish.direction *= -1;
    fish.verticalSpeed = -0.85 + Math.random() * 1.7;
    fish.nextTurn = now + 3500 + Math.random() * 6000;
  }
  fish.x += fish.direction * fish.speed * delta;
  fish.y += fish.verticalSpeed * delta + Math.sin(now / 1150 + fish.phase) * 0.008;
  if (fish.x < 7 || fish.x > 93) {
    fish.direction *= -1;
    fish.x = Math.max(7, Math.min(93, fish.x));
  }
  if (fish.y < 10 || fish.y > 72) {
    fish.verticalSpeed *= -1;
    fish.y = Math.max(10, Math.min(72, fish.y));
  }
}

function animate(now) {
  const delta = Math.min((now - previousFrame) / 1000, 0.04);
  previousFrame = now;
  if (currentUser) {
    fishList.forEach((fish) => {
      if (!fish.alive) return;
      if (isViewingOwnAquarium()) {
        const hungryFor = Date.now() - fish.lastFedAt;
        if (hungryFor > HUNGER_LIMIT_MS) fish.health = Math.max(18, fish.health - delta * 0.02);
      }
      updateFishGrowth(fish, delta);
      if (fish.alive) swimFish(fish, now, delta);
      renderFish(fish, now);
    });

    if (now - lastHudUpdate > 500) {
      updateHud();
      lastHudUpdate = now;
    }
    if (now - lastSaveAt > 5000) {
      saveCurrentAquarium();
      lastSaveAt = now;
    }
  }
  requestAnimationFrame(animate);
}

authTabs.forEach((tab) => tab.addEventListener('click', () => setAuthMode(tab.dataset.authMode)));

authForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const displayName = authUsernameInput.value.trim();
  const password = authPasswordInput.value;
  authError.textContent = '';

  if (displayName.length < 3 || password.length < 4) {
    authError.textContent = 'Kullanıcı adı en az 3, şifre en az 4 karakter olmalı.';
    return;
  }

  authSubmitButton.disabled = true;
  try {
    await api(authMode, {displayName, password});
    await openSession(password);
    authPasswordInput.value = '';
  } catch (error) {
    authError.textContent = error.message;
  } finally {
    authSubmitButton.disabled = false;
  }
});

logoutButton.addEventListener('click', logout);
viewMemberButton.addEventListener('click', async () => {
  const request = ++visitRequest;
  try {
    const account = await api('visit/' + encodeURIComponent(memberSelect.value));
    if (request !== visitRequest || !currentUser) return;
    visitState = account.state;
    showAquarium(account);
  } catch (error) {
    storageWarning.textContent = error.message;
    storageWarning.hidden = false;
  }
});
returnOwnButton.addEventListener('click', () => { ++visitRequest; showOwnAquarium(); });

classSelect.addEventListener('change', () => {
  if (!isViewingOwnAquarium()) return;
  switchClassroom(classSelect.value || DEFAULT_CLASS_ID);
});

classForm.addEventListener('submit', (event) => {
  event.preventDefault();
  if (!isViewingOwnAquarium()) return;
  const className = normalizeClassName(classNameInput.value);
  if (!className) return;
  const classrooms = getClassrooms(currentUser.key);
  const existing = classrooms.find((classroom) => classroom.name.toLocaleLowerCase('tr-TR') === className.toLocaleLowerCase('tr-TR'));
  const nextClassId = existing?.id || createClassId(className);
  if (!existing) {
    const classroom = { id: nextClassId, name: className };
    classrooms.push({ ...classroom, theme: getThemeForClassroom(classroom, classrooms.length) });
    saveClassrooms(currentUser.key, classrooms);
  }
  classNameInput.value = '';
  switchClassroom(nextClassId);
});

fishForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!isViewingOwnAquarium()) return;
  const name = fishNameInput.value.trim();
  if (!name) return;
  const previousCount = fishList.length;
  createFish(name, fishTypeInput.value);
  const saved = await flushChanges();
  if (!saved) {
    if (fishList.length > previousCount) {
      const fish = fishList.pop();
      fish.element?.remove();
      updateHud();
    }
    return;
  }
  fishNameInput.value = '';
  fishNameInput.focus();
});

waitingOnly.addEventListener('change', renderStudentList);

document.addEventListener('visibilitychange', () => {
  if (document.hidden) saveCurrentAquarium();
});

async function openSession(password) {
  const account = await api('me');
  ownState = account.state;
  revision = account.revision;
  members = new Map(account.members.map(member => [member.key, member]));
  if (password && !revision) {
    try { await importLegacyState(account.key, password); }
    catch { window.alert('Eski tarayıcı kaydı okunamadı. Kaynak veriler tarayıcınızda korunuyor.'); }
  }
  enterApp(account.key, account.displayName);
}

openSession().catch(error => {
  if (error.status !== 401) authError.textContent = 'Uygulama sunucusuna bağlanılamadı.';
});
requestAnimationFrame(animate);
