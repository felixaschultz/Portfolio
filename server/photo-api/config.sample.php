<?php
/**
 * Copy to config.php (never commit that file) and fill in the secrets.
 * Generate each secret with:  php -r "echo bin2hex(random_bytes(32)), PHP_EOL;"
 */
return [
    // Public URL of this install, no trailing slash.
    'base_url' => 'https://photo-api.felix-schultz.dk',

    // Signs private image URLs, sessions and CSRF tokens. Changing it invalidates all signed URLs.
    'app_secret' => '',

    // Bearer key the portfolio site uses to read private albums via the API.
    'api_key' => '',

    // Bearer key for the write API (migration scripts). Leave empty to disable writes over the API.
    // Keep it separate from api_key: the site only ever needs read access.
    'admin_api_key' => '',

    // One-time token for /setup?token=… (creating the admin login). Clear it after setup if you like.
    'setup_token' => '',

    // Signs album-invite requests to the site, which sends the emails. Same value as the site's
    // PHOTO_LIBRARY_INVITE_SECRET. Leave empty to turn invite emails off.
    'invite_secret' => '',

    'site_name' => 'Photo library',

    // Portfolio site — the dashboard reads its categories and tags from /api/gallery-taxonomy.
    'site_url' => 'https://www.felix-schultz.net',

    // Upload chunk size in bytes. Must stay below the host's post_max_size (see System page).
    'chunk_size' => 4 * 1024 * 1024,

    'jpeg_quality' => 85,
    'webp_quality' => 82,
];
