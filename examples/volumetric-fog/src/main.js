import { createAirVolumetricParticleField } from 'cocosair';
import { runVolumeLab } from '../../volumetric-smoke/src/lab.js';
runVolumeLab('fog', (app, options) => createAirVolumetricParticleField(app, options)).catch((e) => {
    document.getElementById('status').value = String(e);
    console.error(e);
});
