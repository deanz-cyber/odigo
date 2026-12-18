export const topics = ['Muzika', 'Internet', 'Igre', 'Druženje'];

export const presenceStatuses = Object.freeze([
    { id: 1, label: 'Dostupan', tone: 'available', sound: 'STSonline' },
    { id: 2, label: 'Ne uznemiravaj', tone: 'busy', sound: 'STSdnd' },
    { id: 3, label: 'Vraćam se odmah', tone: 'away', sound: 'STSbrb' },
    { id: 4, label: 'Odsutan', tone: 'away', sound: 'STSaway' },
    { id: 5, label: 'Van mreže', tone: 'unknown', sound: 'STSsilent' },
    { id: 6, label: 'Na sastanku', tone: 'busy', sound: 'STSdnd' },
]);

export const offlineStatus = presenceStatuses[4].label;
export const finderVisibility = Object.freeze({ visible: 1, hidden: 2 });

export function normalizePresenceStatus(status) {
    if (status === 'Zauzet') return presenceStatuses[1].label;
    return presenceStatuses.find(option => option.label === status || option.id === status)?.label;
}

export const filters = {
    site: ['Zajednica', 'Sve zajednice', ['retro.example', 'radio.example']],
    age: ['Starosna grupa', 'Sve grupe', ['18–24', '25–34', '35–49', '50+']],
    gender: ['Pol', 'Svi', ['Ženski', 'Muški', 'Drugo']],
    region: ['Region', 'Ceo svet', ['Srbija', 'Mađarska', 'Ostalo']],
    language: ['Jezik', 'Svi jezici', ['Srpski', 'Engleski', 'Mađarski']],
    occupation: ['Zanimanje', 'Sva zanimanja', ['Učenik / student', 'Tehnologija', 'Umetnost', 'Ostalo']],
    status: ['Moj status', 'Svi statusi', presenceStatuses.map(option => option.label)],
    relationship: ['Lični status', 'Svi statusi', [
        'Slobodan/a', 'Slobodan/a, ali zauzet/a', 'Samohrani roditelj', 'U braku', 'U braku sa decom',
        'Razveden/a', 'Razveden/a, ali zauzet/a', 'U braku, ali tražim', 'Udovac/udovica', 'Udovac/udovica sa decom',
    ]],
    mood: ['Raspoloženje', 'Sva raspoloženja', ['Tu sam', 'Spremna za razgovor', 'Sluša muziku', 'Istražuje internet', 'Odsutan']],
    intention: ['Namera', 'Sve namere', ['Razgovor', 'Upoznavanje', 'Igranje', 'Savet']],
    zodiac: ['Horoskop', 'Svi znakovi', ['Ovan', 'Bik', 'Blizanci', 'Rak', 'Lav', 'Devica', 'Vaga', 'Škorpija', 'Strelac', 'Jarac', 'Vodolija', 'Ribe']],
};
