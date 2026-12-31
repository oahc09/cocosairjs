import { createAirVolumetricParticleField } from 'cocosair';
import { runVolumeLab } from './lab.js';
runVolumeLab('smoke', (app, options) => createAirVolumetricParticleField(app, options)).catch((e) => {
    document.getElementById('status').value = String(e);
    console.error(e);
});
