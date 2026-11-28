<?php defined('PHOTO_API') || exit; ?>
<div class="page-head"><h1>System</h1></div>

<section class="card">
    <h2>Server</h2>
    <table class="checks">
        <?php foreach ($checks as [$label, $value, $ok]): ?>
            <tr>
                <th scope="row"><?= e($label) ?></th>
                <td><?= e($value) ?></td>
                <td class="<?= $ok ? 'ok' : 'warn' ?>"><?= $ok ? 'OK' : 'Check' ?></td>
            </tr>
        <?php endforeach; ?>
    </table>
</section>

<section class="card">
    <h2>Site API</h2>
    <p class="muted">The portfolio reads albums from these endpoints. Without the key only public albums are returned; with it (site preview mode) private albums are included with signed image URLs.</p>
    <pre class="code">GET <?= e(base_url('/api/v1/albums')) ?>

GET <?= e(base_url('/api/v1/albums/{slug}')) ?>

Authorization: Bearer &lt;api_key from config.php&gt;</pre>
    <p class="muted small">Key ending in …<?= e(substr((string) config('api_key'), -4)) ?>. Set it as <code>PHOTO_API_KEY</code> on the site.</p>
</section>
