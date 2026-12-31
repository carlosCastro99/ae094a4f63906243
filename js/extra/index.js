// Ecrãs seguintes. Cada um é carregado só quando se abre.
import { ICONS } from './common.js';

const lazy = (title, icon, load) => ({
  title, icon,
  render(container, params) {
    let gone = false, cleanup;
    load().then((m) => { if (!gone) cleanup = m.render(container, params); }).catch((e) => {
      console.error(e);
      if (!gone) { const p = document.createElement('p'); p.className = 'card empty'; p.textContent = 'Este ecrã não abriu. Fecha a app e volta a abri-la.'; container.replaceChildren(p); }
    });
    return () => { gone = true; cleanup?.(); };
  },
});
export const views = {
  meds: lazy('Medicação', ICONS.meds, () => import('./meds.js')),
  labs: lazy('Exames e análises', ICONS.labs, () => import('./labs.js')),
  altas: lazy('Altas e consultas', ICONS.altas, () => import('./altas.js')),
  ementa: lazy('Ementa da semana', ICONS.ementa, () => import('./ementa.js')),
  questions: lazy('Perguntas à equipa', ICONS.questions, () => import('./questions.js')),
  report: lazy('Resumo e PDF', ICONS.report, () => import('./report.js')),
  timelapse: lazy('Timelapse', ICONS.timelapse, () => import('./timelapse.js')),
};
