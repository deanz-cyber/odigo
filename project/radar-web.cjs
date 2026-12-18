const publicOrigin = process.env.RADAR_PUBLIC_ORIGIN;
const port = Number(process.env.PORT ?? process.env.RADAR_PORT ?? 18765);

if (!publicOrigin) throw new Error('Podesi RADAR_PUBLIC_ORIGIN na javnu HTTPS adresu Radar Chata.');

import('./server.mjs').then(({ createPublicServer }) => {
    const server = createPublicServer(publicOrigin);
    server.listen(port, '127.0.0.1');
}).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
});
