CREATE TABLE portal_releases (
    id TEXT PRIMARY KEY,
    platform TEXT NOT NULL CHECK (platform IN ('windows', 'android')),
    version TEXT NOT NULL,
    file_name TEXT NOT NULL,
    file_size TEXT NOT NULL,
    release_date DATE NOT NULL,
    download_url TEXT NOT NULL,
    sha256 TEXT,
    notes_fr TEXT NOT NULL DEFAULT '',
    notes_mg TEXT NOT NULL DEFAULT '',
    notes_en TEXT NOT NULL DEFAULT '',
    is_latest BOOLEAN NOT NULL DEFAULT FALSE,
    active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO portal_releases (
    id, platform, version, file_name, file_size, release_date, download_url, sha256,
    notes_fr, notes_mg, notes_en, is_latest
) VALUES
    ('windows-latest', 'windows', '2.4.0', 'Varotra-Setup-2.4.0-x64.exe', '86.4 Mo', '2026-11-18',
     'https://varotra.site/downloads/Varotra-Setup-2.4.0-x64.exe',
     'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
     'Synchronisation cloud multi-magasins accélérée, contrôle serveur des licences, impression ticket thermique 58/80mm et export comptable consolidé.',
     'Fampifandraisana cloud haingana kokoa, fanamarinana fahazoan-dalana avy amin’ny mpizara, fanontana rosia 58/80mm ary tatitra kaonty mitambatra.',
     'Faster multi-store cloud sync, server-side license verification, 58/80mm thermal receipt printing, and consolidated accounting export.',
     TRUE),
    ('android-latest', 'android', '2.4.0', 'Varotra-Mobile-2.4.0.apk', '42.8 Mo', '2026-11-18',
     'https://varotra.site/downloads/Varotra-Mobile-2.4.0.apk',
     '8f434346648f6b96df89dda901c5176b10a6d83961dd3c1ac88b59b2dc327aa4',
     'Caisse mobile hors ligne avec reprise de synchronisation automatique, scan code-barres par caméra et support tablettes Android 9+.',
     'Kaesy finday tsy mila tambajotra mandefa angona ho azy, fitarafana kaody-bara amin’ny fakantsary ary mety amin’ny takelaka Android 9+.',
     'Offline-capable mobile register with automatic sync recovery, camera barcode scanning, and Android 9+ tablet support.',
     TRUE);
