const inputHandle = document.getElementById('inputHandle');
const btnConvertir = document.getElementById('btnConvertir');
const resultado = document.getElementById('resultado');
const mediaContainer = document.getElementById('mediaContainer');
const avatarImg = document.getElementById('avatarImg');
const bannerImg = document.getElementById('bannerImg');
const btnDownloadAvatar = document.getElementById('btnDownloadAvatar');
const btnDownloadBanner = document.getElementById('btnDownloadBanner');

// Múltiples instancias públicas de Piped (fallback automático)
const INSTANCIAS = [
    'https://pipedapi.kavin.rocks',
    'https://pipedapi.adminforge.de',
    'https://api.piped.projectsegfau.lt',
    'https://pipedapi.in.projectsegfau.lt'
];

let currentChannelName = 'canal';

btnConvertir.addEventListener('click', resolverCanal);
inputHandle.addEventListener('keypress', (e) => {
    if (e.key === 'Enter') resolverCanal();
});

async function resolverCanal() {
    const rawInput = inputHandle.value.trim();
    if (!rawInput) return;

    // 1. Limpiar input para obtener solo el handle o ID
    let query = rawInput;
    if (query.includes('youtube.com/@')) {
        query = '@' + query.split('@')[1].split('/')[0].split('?')[0];
    } else if (query.includes('youtube.com/channel/')) {
        query = query.split('channel/')[1].split('/')[0].split('?')[0];
    } else if (!query.startsWith('@') && !query.startsWith('UC')) {
        query = '@' + query;
    }

    mostrarEstado('Buscando...', '');
    mediaContainer.classList.add('oculto');
    btnConvertir.disabled = true;

    // 2. Probar cada instancia hasta que una responda
    let data = null;
    let errorUltimo = '';

    for (const instancia of INSTANCIAS) {
        try {
            const url = `${instancia}/channels/tabs?data=${encodeURIComponent(JSON.stringify({
                url: `/channel/${query.replace('@','')}`
            }))}`;
            
            // Piped permite resolver por handle directamente así:
            const response = await fetch(`${instancia}/search?q=${encodeURIComponent(query)}&filter=channels`, {
                headers: { 'Accept': 'application/json' }
            });
            
            if (!response.ok) continue;
            const searchData = await response.json();
            
            if (!searchData.items || searchData.items.length === 0) continue;
            
            // Tomar el primer resultado que coincida
            const canal = searchData.items[0];
            data = {
                id: canal.url?.replace('/channel/', '') || canal.id,
                name: canal.title || canal.name || 'Canal',
                avatar: canal.avatar || canal.thumbnail,
                banner: canal.banner || null,
                description: canal.description || ''
            };
            
            // Si no tenemos ID aún, lo resolvemos con el endpoint de canal
            if (!data.id || !data.id.startsWith('UC')) {
                const channelRes = await fetch(`${instancia}/channel/${data.id || query.replace('@','')}`);
                if (channelRes.ok) {
                    const channelData = await channelRes.json();
                    data.id = channelData.id;
                    data.avatar = channelData.avatarUrl || data.avatar;
                    data.banner = channelData.bannerUrl || data.banner;
                    data.name = channelData.name || data.name;
                }
            }
            
            if (data.id && data.id.startsWith('UC')) break;
        } catch (e) {
            errorUltimo = e.message;
            continue;
        }
    }

    if (!data || !data.id || !data.id.startsWith('UC')) {
        mostrarEstado(`No se pudo resolver el canal. ${errorUltimo || 'Prueba con otro @handle.'}`, 'error');
        btnConvertir.disabled = false;
        return;
    }

    // 3. Mostrar resultados
    const linkPermanente = `https://www.youtube.com/channel/${data.id}`;
    mostrarEstado(
        `<strong>${data.name}</strong><br><a href="${linkPermanente}" target="_blank" style="color:inherit;">${linkPermanente}</a>`,
        'exito'
    );

    currentChannelName = data.name.replace(/[^a-zA-Z0-9_\-]/g, '_').substring(0, 30) || 'canal';

    let hayAvatar = false, hayBanner = false;

    if (data.avatar) {
        avatarImg.src = data.avatar;
        hayAvatar = true;
    }
    if (data.banner) {
        bannerImg.src = data.banner;
        hayBanner = true;
    }

    if (hayAvatar || hayBanner) {
        mediaContainer.classList.remove('oculto');
        btnDownloadAvatar.disabled = !hayAvatar;
        btnDownloadBanner.disabled = !hayBanner;
    }

    btnConvertir.disabled = false;
}

// Descarga directa (Piped sirve las imágenes sin problemas de CORS)
btnDownloadAvatar.addEventListener('click', () => descargarImagen(avatarImg.src, `${currentChannelName}_avatar.jpg`));
btnDownloadBanner.addEventListener('click', () => descargarImagen(bannerImg.src, `${currentChannelName}_banner.jpg`));

async function descargarImagen(url, nombreArchivo) {
    try {
        const response = await fetch(url);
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
        alert('No se pudo descargar. Haz clic largo sobre la imagen para guardarla manualmente.');
    }
}

function mostrarEstado(mensaje, tipo) {
    resultado.innerHTML = mensaje;
    resultado.className = 'resultado';
    if (tipo) resultado.classList.add(tipo);
    resultado.classList.remove('oculto');
}