import { createAirVolumetricParticleField } from 'cocosair';
import { runVolumeLab } from '../../volumetric-smoke/src/lab.js';
runVolumeLab('fire', (app, options) => createAirVolumetricParticleField(app, options)).catch((e) => {
    document.getElementById('status').value = String(e);
    console.error(e);
});
