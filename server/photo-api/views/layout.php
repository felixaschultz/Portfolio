<?php defined('PHOTO_API') || exit; $loggedIn = is_logged_in(); ?>
<!doctype html>
<html lang="en">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="robots" content="noindex, nofollow">
    <meta name="csrf-token" content="<?= e(csrf_token()) ?>">
    <title><?= e($title ?? '') ?> · <?= e(config('site_name', 'Photo library')) ?></title>
    <link rel="stylesheet" href="<?= e(asset('app.css')) ?>">
</head>
<body>
<?php if ($loggedIn): ?>
    <header class="topbar">
        <a class="brand" href="/"><span class="brand-dot" aria-hidden="true"></span><?= e(config('site_name', 'Photo library')) ?></a>
        <nav class="topnav">
            <a href="/" <?= request_path() === '/' || str_starts_with(request_path(), '/albums') ? 'aria-current="page"' : '' ?>>Albums</a>
            <a href="/system" <?= request_path() === '/system' ? 'aria-current="page"' : '' ?>>System</a>
            <form method="post" action="/logout">
                <input type="hidden" name="_csrf" value="<?= e(csrf_token()) ?>">
                <button type="submit" class="link-button">Log out</button>
            </form>
        </nav>
    </header>
<?php endif; ?>
    <main class="<?= $loggedIn ? 'page' : 'page page--narrow' ?>">
        <?= $content ?>
    </main>
    <div class="toast" id="toast" role="status" aria-live="polite" hidden></div>
    <script src="<?= e(asset('app.js')) ?>" defer></script>
</body>
</html>
