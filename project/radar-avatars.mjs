const radarChatAvatars = [
    { id: 1, name: 'Riđa kosa' },
    { id: 2, name: 'Naočare' },
    { id: 3, name: 'Srebrna kosa' },
    { id: 4, name: 'Zelene slušalice' },
    { id: 5, name: 'Žuti džemper' },
    { id: 6, name: 'Istraživač' },
    { id: 7, name: 'Ljubičasta kosa' },
    { id: 8, name: 'DJ' },
    { id: 9, name: 'Mačka' },
    { id: 10, name: 'Robot' },
    { id: 11, name: 'Astronaut' },
    { id: 12, name: 'Lisica' },
];

const originalGalleryCount = 10;
const originalGalleryColumns = 5;
const originalGalleryRows = 4;
const originalGallerySize = originalGalleryColumns * originalGalleryRows;
const firstOriginalId = radarChatAvatars.length + 1;

export const avatarGalleries = Array.from({ length: originalGalleryCount }, (_, gallery) => ({
    name: `Galerija ${gallery}`,
    columns: originalGalleryColumns,
    avatars: Array.from({ length: originalGallerySize }, (_, index) => ({
        id: firstOriginalId + gallery * originalGallerySize + index,
        name: `Avatar ${index + 1}`,
    })),
}));
avatarGalleries.push({ name: 'Radar Chat', columns: 4, avatars: radarChatAvatars });

export const maxAvatarId = firstOriginalId + originalGalleryCount * originalGallerySize - 1;

export function hasGalleryAvatar(id) {
    return Number.isInteger(id) && id >= 1 && id <= maxAvatarId;
}

export function avatarGalleryIndex(id) {
    if (!hasGalleryAvatar(id)) return 0;
    return id < firstOriginalId ? originalGalleryCount : Math.floor((id - firstOriginalId) / originalGallerySize);
}

export function defaultAvatarId(profileId) {
    let hash = 2166136261;
    for (const letter of profileId) hash = Math.imul(hash ^ letter.codePointAt(0), 16777619);
    return firstOriginalId + (hash >>> 0) % (originalGalleryCount * originalGallerySize);
}

export function avatarSprite(id) {
    const original = id >= firstOriginalId;
    const columns = original ? originalGalleryColumns : 4;
    const rows = original ? originalGalleryCount * originalGalleryRows : 3;
    const tile = original ? id - firstOriginalId : id - 1;
    return {
        image: original ? '/avatars/galleries.webp' : '/avatars/gallery.webp',
        size: `${columns * 100}% ${rows * 100}%`,
        position: `${tile % columns * 100 / (columns - 1)}% ${Math.floor(tile / columns) * 100 / (rows - 1)}%`,
    };
}
