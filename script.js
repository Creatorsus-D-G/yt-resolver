const inputHandle = document.getElementById('inputHandle');
const btnConvertir = document.getElementById('btnConvertir');
const resultado = document.getElementById('resultado');
const mediaContainer = document.getElementById('mediaContainer');
const avatarImg = document.getElementById('avatarImg');
const bannerImg = document.getElementById('bannerImg');
const btnDownloadAvatar = document.getElementById('btnDownloadAvatar');
const btnDownloadBanner = document.getElementById('btnDownloadBanner');

let currentChannelName = 'canal';

btnConvertir.addEventListener('click', resolverCanal);
inputHandle.addEventListener('keypress', (e) => {
    if (e.key === 'Enter') resolverCanal();
});

async function resolverCanal() {
    const rawInput = inputHandle.value.trim();
    if (!rawInput) return;

    let handle = rawInput;
    if (handle.includes('youtube.com/@')) {
        handle = handle.split('@')[1].split('/')[0].split('?')[0];
    } else if (handle.startsWith('@')) {
        handle = handle.substring(1);
    }

    mostrarEstado('Buscando...', '');
    mediaContainer.classList.add('oculto');
    btnConvertir.disabled = true;

    const ytUrl = `https://www.youtube.com/@${handle}`;
    const proxyUrl = `https://api.allorigins.win/raw?url=${encodeURIComponent(ytUrl)}`;

    try {
        const response = await fetch(proxyUrl);
        if (!response.ok) throw new Error('Error de red o proxy caído.');
        
        const html = await response.text();

        // 1. Extraer ID permanente
        const idMatch = html.match(/"externalId":"(UC[a-zA-Z0-9_-]{22})"/) || 
                        html.match(/"channelId":"(UC[a-zA-Z0-9_-]{22})"/);

        if (!idMatch || !idMatch[1]) throw new Error('No se encontró el ID. Verifica el @handle.');

        const linkPermanente = `https://www.youtube.com/channel/${idMatch[1]}`;
        mostrarEstado(`¡Encontrado!<br><a href="${linkPermanente}" target="_blank" style="color:inherit;">${linkPermanente}</a>`, 'exito');

        // 2. Extraer nombre del canal (del título de la página)
        const titleMatch = html.match(/<title>([^<]+)<\/title>/);
        if (titleMatch) {
            currentChannelName = titleMatch[1].replace(' - YouTube', '').trim()
                .replace(/[^a-zA-Z0-9_\-]/g, '_').substring(0, 30) || 'canal';
        }

        // 3. Extraer URLs de avatar y banner
        const avatarMatch = html.match(/"avatar":\{"thumbnails":\[\{"url":"([^"]+)"/);
        const bannerMatch = html.match(/"banner":\{"thumbnails":\[\{"url":"([^"]+)"/);

        let hayAvatar = false, hayBanner = false;

        if (avatarMatch && avatarMatch[1]) {
            avatarImg.src = avatarMatch[1];
            hayAvatar = true;
        }

        if (bannerMatch && bannerMatch[1]) {
            bannerImg.src = bannerMatch[1];
            hayBanner = true;
        }

        if (hayAvatar || hayBanner) {
            mediaContainer.classList.remove('oculto');
            btnDownloadAvatar.disabled = !hayAvatar;
            btnDownloadBanner.disabled = !hayBanner;
        } else {
            mostrarEstado('Encontrado, pero el canal no tiene imágenes públicas.', 'exito');
        }

    } catch (error) {
        mostrarEstado(`Error: ${error.message}`, 'error');
    } finally {
        btnConvertir.disabled = false;
    }
}

// Lógica de descarga usando Blob
btnDownloadAvatar.addEventListener('click', () => descargarImagen(avatarImg.src, `${currentChannelName}_avatar.jpg`));
btnDownloadBanner.addEventListener('click', () => descargarImagen(bannerImg.src, `${currentChannelName}_banner.jpg`));

async function descargarImagen(url, nombreArchivo) {
    try {
        const proxyUrl = `https://api.allorigins.win/raw?url=${encodeURIComponent(url)}`;
        const response = await fetch(proxyUrl);
        const blob = await response.blob();
        const objectUrl = URL.createObjectURL(blob);
        
        const link = document.createElement('a');
        link.href = objectUrl;
        link.download = nombreArchivo;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(objectUrl);
    } catch (e) {
        alert('No se pudo descargar la imagen. Puedes hacer clic largo sobre ella para guardarla manualmente.');
    }
}

function mostrarEstado(mensaje, tipo) {
    resultado.innerHTML = mensaje;
    resultado.className = 'resultado';
    if (tipo) resultado.classList.add(tipo);
    resultado.classList.remove('oculto');
}