const form = document.getElementById('login');
const view = document.getElementById('student-view');
const message = document.getElementById('message');
const heading = document.getElementById('heading');
const code = document.getElementById('code');
const aquarium = document.getElementById('student-aquarium');
let swimmers = [];
let previousFrame = 0;
let turnAt = 0;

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
  swimmers = fish.school.map((member, index) => {
    const swimmer = document.createElement('div');
    swimmer.className = 'student-swimmer';
    const direction = member.direction ?? (index % 2 ? -1 : 1);
    const x = Math.max(10, Math.min(90, member.x ?? 12 + index * 19 % 75));
    const y = Math.max(12, Math.min(76, member.y ?? 20 + index * 17 % 55));
    swimmer.style.left = x + '%';
    swimmer.style.top = y + '%';
    const type = ['goldfish','angelfish','betta','guppy'].includes(member.type) ? member.type : 'goldfish';
    const image = document.createElement('div');
    image.className = 'student-fish-image';
    image.style.width = Math.round(145 * (member.size ?? 1)) + 'px';
    image.style.aspectRatio = type === 'angelfish' ? '1.07' : '1.5';
    image.style.setProperty('--student-tail-start', ({goldfish:'62%',angelfish:'72%',betta:'59%',guppy:'58%'})[type]);
    const makeLayer = (className, alt='') => {
      const layer = document.createElement('img');
      layer.className = 'fish-image-layer ' + className;
      layer.src = '/assets/' + type + '.png';
      layer.alt = alt;
      layer.draggable = false;
      return layer;
    };
    const body = makeLayer('fish-body-image', member.own ? '' : 'Sınıf balığı');
    const tail = makeLayer('fish-tail-image');
    const fin = makeLayer('fish-fin-image');
    image.append(body, tail, fin);
    swimmer.appendChild(image);
    if (member.own) {
      const label = document.createElement('strong');
      label.textContent = fish.name + ' · Balığım';
      swimmer.classList.add('own-fish');
      swimmer.appendChild(label);
    }
    school.appendChild(swimmer);
    return {
      element:swimmer,
      image,
      x,
      y,
      direction,
      speed: 0,
      phase: index * 1.7 + Math.random() * 5,
      targetX: 8 + Math.random() * 84,
      targetY: 12 + Math.random() * 62,
      nextTurn: performance.now() + 2000 + Math.random() * 5000,
      verticalSpeed: 0,
      bank: 0,
    };
  });
  previousFrame = performance.now();
  turnAt = previousFrame + 3000;
  aquarium.classList.toggle('reduced-motion', matchMedia('(prefers-reduced-motion: reduce)').matches);
  feed.disabled = credits < 1;
  const credits = Number.isInteger(fish.feedCredits) ? fish.feedCredits : 0;
  document.getElementById('credits').textContent = 'Yem hakkı: ' + credits;
  const taskList = document.getElementById('tasks');
  taskList.replaceChildren();
  (Array.isArray(fish.tasks) ? fish.tasks : []).forEach(task => {
    const row = document.createElement('div');
    row.className = 'student-task';
    const label = document.createElement('span'); label.textContent = task.label + (task.status === 'completed' ? ' · Tamamlandı' : '');
    row.appendChild(label);
    if (task.status === 'assigned') {
      const done = document.createElement('button'); done.type = 'button'; done.textContent = 'Tamamladım';
      done.addEventListener('click', async () => {
        done.disabled = true;
        try { await request('complete-task', {taskId:task.id}); await showFish(); }
        catch(error) { message.textContent = error.message; done.disabled = false; }
      });
      row.appendChild(done);
    }
    taskList.appendChild(row);
  });
  document.getElementById('feeding').textContent = credits ? 'Kazandığın yem hakkını kullanabilirsin.' : 'Yem hakkı kazanmak için görevlerini tamamla.';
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

function animateSchool(now) {
  const delta = Math.min((now - previousFrame) / 1000, 0.04);
  previousFrame = now;
  if (!document.hidden && !aquarium.hidden) {
    const reducedMotion = aquarium.classList.contains('reduced-motion');
    swimmers.forEach(fish => {
      if (now > fish.nextTurn) {
        fish.targetX = 8 + Math.random() * 84;
        fish.targetY = 12 + Math.random() * 62;
        fish.nextTurn = now + 2500 + Math.random() * 6500;
      }

      let steerX = fish.targetX - fish.x;
      let steerY = fish.targetY - fish.y;
      swimmers.forEach(other => {
        if (other === fish) return;
        const dx = fish.x - other.x;
        const dy = fish.y - other.y;
        const distanceSquared = dx * dx + dy * dy;
        if (distanceSquared > 0 && distanceSquared < 100) {
          const strength = (10 - Math.sqrt(distanceSquared)) / 10;
          steerX += dx / Math.sqrt(distanceSquared) * strength * 18;
          steerY += dy / Math.sqrt(distanceSquared) * strength * 12;
        }
      });

      steerX += fish.direction * 2.5;
      steerY += Math.sin(now / 1300 + fish.phase) * 2.2;
      const length = Math.hypot(steerX, steerY) || 1;
      const desiredSpeed = reducedMotion ? 0 : 2.5 + Math.min(length * 0.22, 3.5);
      const desiredX = steerX / length * desiredSpeed;
      const desiredY = steerY / length * desiredSpeed * 0.72;
      const response = Math.min(1, delta * 0.8);
      fish.speed += (desiredX - fish.speed) * response;
      fish.verticalSpeed += (desiredY - fish.verticalSpeed) * response;
      fish.x += fish.speed * delta;
      fish.y += fish.verticalSpeed * delta;

      if (fish.x < 7 || fish.x > 93) {
        fish.x = Math.max(7, Math.min(93, fish.x));
        fish.speed *= -0.55;
        fish.targetX = 10 + Math.random() * 80;
      }
      if (fish.y < 10 || fish.y > 72) {
        fish.y = Math.max(10, Math.min(72, fish.y));
        fish.verticalSpeed *= -0.55;
        fish.targetY = 12 + Math.random() * 60;
      }

      if (Math.abs(fish.speed) > 0.12) fish.direction = fish.speed > 0 ? 1 : -1;
      fish.bank = Math.max(-4, Math.min(4, fish.verticalSpeed * fish.direction * 2));
      fish.element.style.left = fish.x + '%';
      fish.element.style.top = fish.y + '%';
      const facing = fish.direction > 0 ? -1 : 1;
      fish.image.style.transform = `translate(-50%, -50%) scaleX(${facing}) rotate(${fish.bank}deg)`;
    });
  }
  requestAnimationFrame(animateSchool);
}
requestAnimationFrame(animateSchool);
