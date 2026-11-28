<?php defined('PHOTO_API') || exit; ?>
<section class="card auth-card">
    <h1>Create admin login</h1>
    <p class="muted">This is the only account. Setup locks itself once it exists.</p>
    <?php if ($error): ?><p class="alert"><?= e($error) ?></p><?php endif; ?>
    <form method="post" class="stack">
        <input type="hidden" name="_csrf" value="<?= e(csrf_token()) ?>">
        <input type="hidden" name="token" value="<?= e($token) ?>">
        <label>Email <input type="email" name="email" autocomplete="username" required autofocus></label>
        <label>Password <input type="password" name="password" autocomplete="new-password" minlength="12" required></label>
        <label>Repeat password <input type="password" name="password_confirm" autocomplete="new-password" minlength="12" required></label>
        <button type="submit" class="button button--primary">Create account</button>
    </form>
</section>
