const inputHandle = document.getElementById('inputHandle');
const btnConvertir = document.getElementById('btnConvertir');
const resultado = document.getElementById('resultado');
const mediaContainer = document.getElementById('mediaContainer');
const avatarImg = document.getElementById('avatarImg');
const bannerImg = document.getElementById('bannerImg');
const btnDownloadAvatar = document.getElementById('btnDownloadAvatar');
const btnDownloadBanner = document.getElementById('btnDownloadBanner');

// Fallback por si la API de estado falla
const INSTANCIAS_RESERVA = [
    'https://yewtu.be',
    'https://inv.tux.pizza',
    'https://invidious.fdn.fr'
];

let currentChannelName = 'canal';
let instanciasActivas = [];

btnConvertir.addEventListener('click', resolverCanal);
inputHandle.addEventListener('keypress', (e) => {
    if (e.key === 'Enter') resolverCanal();
});

// 1. Obtener instancias saludables al cargar la página
async function cargarInstanciasSaludables() {
    try {
        const response = await fetch('https://api.invidious.io/instances?sort_by=type,users', {
            signal: AbortSignal.timeout(5000)
        });
        const data = await response.json();
        
        // Filtramos solo las que son HTTPS y tienen 100% de salud
        const sanas = data
            .filter(inst => inst[1].type === 'https' && inst[1].health === 100)
            .slice(0, 5) // Tomamos las top 5
            .map(inst => inst[1].uri);
            
        instanciasActivas = sanas.length > 0 ? sanas : INSTANCIAS_RESERVA;
    } catch (error) {
        console.warn('No se pudo obtener la lista de instancias, usando reserva.', error);
        instanciasActivas = INSTANCIAS_RESERVA;
    }
}

// Llamamos a esto apenas se carga el script
cargarInstanciasSaludables();

async function resolverCanal() {
    const rawInput = inputHandle.value.trim();
    if (!rawInput) {
        mostrarEstado('Por favor, ingresa un @handle o link.', 'error');
        return;
    }

    // 2. Limpiar input
    let query = rawInput;
    if (query.includes('youtube.com/@')) {
        query = '@' + query.split('@')[1].split('/')[0].split('?')[0];
    } else if (query.includes('youtube.com/channel/')) {
        query = query.split('channel/')[1].split('/')[0].split('?')[0];
    } else if (!query.startsWith('@') && !query.startsWith('UC')) {
        query = '@' + query;
    }

    mostrarEstado('Obteniendo instancias saludables y buscando...', '');
    mediaContainer.classList.add('oculto');
    btnConvertir.disabled = true;

    let data = null;
    let errores = [];

    // 3. Probar las instancias que sabemos que están vivas
    for (const instancia of instanciasActivas) {
        try {
            const url = `${instancia}/api/v1/channels/${encodeURIComponent(query)}`;
            const response = await fetch(url, {
                headers: { 'Accept': 'application/json' },
                signal: AbortSignal.timeout(6000) // 6 segundos máximo por instancia
            });
            
            if (!response.ok) {
                errores.push(`${instancia}: HTTP ${response.status}`);
                continue;
            }
            
            const channelData = await response.json();
            
            if (!channelData.authorId) {
                errores.push(`${instancia}: Sin ID`);
                continue;
            }

            data = {
                id: channelData.authorId,
                name: channelData.author || 'Canal',
                avatar: channelData.authorThumbnails?.[channelData.authorThumbnails.length - 1]?.url || null,
                banner: channelData.banner?.[0]?.url || null
            };

            break; // Éxito, salimos del loop
            
        } catch (error) {
            errores.push(`${instancia}: ${error.name === 'TimeoutError' ? 'Timeout' : error.message}`);
            continue;
        }
    }

    // 4. Manejar resultados
    if (!data || !data.id) {
        const detalle = errores.length > 0 ? `\n\nDetalles:\n${errores.join('\n')}` : '';
        mostrarEstado(
            `No se pudo resolver el canal.${detalle}\n\nPosibles causas:\n• El @handle no existe\n• Las instancias saludables cambiaron (recarga la página)\n• Problema de red`,
            'error'
        );
        btnConvertir.disabled = false;
        return;
    }

    // 5. Mostrar resultados exitosos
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
    } else {
        mostrarEstado(
            `<strong>${data.name}</strong> encontrado, pero no tiene imágenes públicas.<br><a href="${linkPermanente}" target="_blank" style="color:inherit;">${linkPermanente}</a>`,
            'exito'
        );
    }

    btnConvertir.disabled = false;
}

// Descarga de imágenes
btnDownloadAvatar.addEventListener('click', () => descargarImagen(avatarImg.src, `${currentChannelName}_avatar.jpg`));
btnDownloadBanner.addEventListener('click', () => descargarImagen(bannerImg.src, `${currentChannelName}_banner.jpg`));

async function descargarImagen(url, nombreArchivo) {
    try {
        const response = await fetch(url);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        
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
        alert(`No se pudo descargar: ${e.message}\n\nHaz clic largo sobre la imagen para guardarla manualmente.`);
    }
}

function mostrarEstado(mensaje, tipo) {
    resultado.innerHTML = mensaje.replace(/\n/g, '<br>');
    resultado.className = 'resultado';
    if (tipo) resultado.classList.add(tipo);
    resultado.classList.remove('oculto');
}