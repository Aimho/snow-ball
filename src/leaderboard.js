const panel = document.querySelector('#leaderboard');
const list = document.querySelector('#leaderboard-rows');
let rendered;
let currentPlayer;

export function renderLeaderboard(leaders, ownNumber) {
  if (leaders === rendered && ownNumber === currentPlayer) return;
  panel.hidden = !leaders?.length;
  rendered = leaders;
  currentPlayer = ownNumber;

  for (const [index, entry] of (leaders ?? []).entries()) {
    let row = list.children[index];
    if (!row) {
      row = document.createElement('li');
      for (const className of ['rank', 'leader-name', 'leader-mass']) {
        const column = document.createElement('span');
        column.className = className;
        row.append(column);
      }
      row.children[0].textContent = index + 1;
      list.append(row);
    }
    const name = (entry.kind === 'bot' ? '🤖 봇 ' : '플레이어 ') + entry.number;
    const mass = String(entry.mass);
    if (row.children[1].textContent !== name) row.children[1].textContent = name;
    if (row.children[2].textContent !== mass) row.children[2].textContent = mass;
    if (entry.kind === 'player' && entry.number === ownNumber) row.setAttribute('aria-current', 'true');
    else row.removeAttribute('aria-current');
  }

  while (list.children.length > (leaders?.length ?? 0)) list.lastElementChild.remove();
}
