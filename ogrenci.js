const form = document.getElementById('login');
const view = document.getElementById('student-view');
const message = document.getElementById('message');
const heading = document.getElementById('heading');
const code = document.getElementById('code');

async function request(route, payload) {
  const response = await fetch('/api/student/' + route, payload === undefined ? {} : {
    method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(payload),
  });
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error), {status:response.status});
  return data;
}

const feed = document.getElementById('feed');
feed.addEventListener('click', async () => {
  feed.disabled = true;
  message.textContent = '';
  try {
    await request('feed', {});
    await showFish();
  } catch (error) {
    message.textContent = error.message;
    feed.disabled = false;
  }
});

async function showFish() {
  const fish = await request('me');
  heading.textContent = fish.className + ' Akvaryumu';
  document.querySelector('.auth-panel').classList.add('student-panel');
  document.getElementById('student-aquarium').dataset.theme = fish.theme;
  const school = document.getElementById('school');
  school.replaceChildren();
  fish.school.forEach((member, index) => {
    const swimmer = document.createElement('div');
    swimmer.className = 'student-swimmer';
    swimmer.style.left = (member.x ?? 12 + index * 19 % 75) + '%';
    swimmer.style.top = (member.y ?? 20 + index * 17 % 55) + '%';
    swimmer.style.animationDelay = -(index % 11) + 's';
    const image = document.createElement('img');
    const type = ['goldfish','angelfish','betta','guppy'].includes(member.type) ? member.type : 'goldfish';
    image.src = '/assets/' + type + '.png';
    image.alt = member.own ? '' : 'Sınıf balığı';
    image.style.width = Math.round(145 * (member.size ?? 1)) + 'px';
    if (member.direction > 0) image.style.transform = 'scaleX(-1)';
    swimmer.appendChild(image);
    if (member.own) {
      const label = document.createElement('strong');
      label.textContent = fish.name + ' · Balığım';
      swimmer.classList.add('own-fish');
      swimmer.appendChild(label);
    }
    school.appendChild(swimmer);
  });
  feed.disabled = fish.fed;
  document.getElementById('feeding').textContent = fish.fed ? 'Bugün yemlendi.' : 'Bugünkü yemini bekliyor.';
  document.getElementById('growth').textContent = 'Büyüme serisi: ' + fish.streak + ' gün';
  form.hidden = true;
  view.hidden = false;
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  const submit = form.querySelector('button');
  submit.disabled = true;
  message.textContent = '';
  try {
    await request('login', {code:code.value});
    code.value = '';
    await showFish();
  } catch (error) { message.textContent = error.message; }
  finally { submit.disabled = false; }
});
document.getElementById('logout').addEventListener('click', async () => {
  try { await request('logout', {}); location.replace('/ogrenci'); }
  catch (error) { message.textContent = error.message; }
});
showFish().catch(error => { if (error.status !== 401) message.textContent = error.message; });
