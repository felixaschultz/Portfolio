<?php defined('PHOTO_API') || exit;
$albumTags = album_tags($album);
$albumCategories = album_categories($album);
$sharedWith = album_shared_with($album);
$categoryTitles = array_column($taxonomy['categories'], 'title', 'slug');
// Selected categories that no longer exist on the site still show, so they can be unticked.
$categoryOptions = $categoryTitles + array_fill_keys(array_diff($albumCategories, array_keys($categoryTitles)), null);
$tagSuggestions = array_values(array_filter($taxonomy['tags'], fn($t) => !in_array(mb_strtolower($t), array_map('mb_strtolower', $albumTags), true)));
?>
<nav class="crumbs"><a href="/">Albums</a> <span aria-hidden="true">/</span></nav>
<div class="page-head">
    <div>
        <h1>
            <?= e($album['title']) ?>
            <span class="badge <?= $album['visibility'] === 'private' ? 'badge--private' : 'badge--public' ?>"><?= $album['visibility'] === 'private' ? 'Private' : 'Public' ?></span>
        </h1>
        <p class="muted" id="album-stats"><?= count($photos) ?> photos · <?= e(format_bytes($bytes)) ?> · /<?= e($album['slug']) ?></p>
        <?php if ($albumCategories || $albumTags || $sharedWith): ?>
            <p class="chips">
                <?php if ($sharedWith): ?><span class="chip chip--shared" title="<?= e(implode(', ', $sharedWith)) ?>">Shared with <?= count($sharedWith) ?></span><?php endif; ?>
                <?php foreach ($albumCategories as $slug): ?><span class="chip chip--category"><?= e($categoryTitles[$slug] ?? $slug) ?></span><?php endforeach; ?>
                <?php foreach ($albumTags as $tag): ?><span class="chip">#<?= e($tag) ?></span><?php endforeach; ?>
            </p>
        <?php endif; ?>
    </div>
    <div class="head-actions">
        <button type="button" class="button" data-open-dialog="album-settings">Settings</button>
        <label class="button button--primary">
            Upload photos
            <input type="file" id="file-input" accept="image/jpeg,image/png,image/webp" multiple hidden>
        </label>
    </div>
</div>

<section class="dropzone" id="dropzone" data-album-id="<?= e($album['id']) ?>">
    <p><strong>Drop photos here</strong> <span class="muted">— JPEG, PNG or WebP. Originals are stored untouched.</span></p>
    <ul class="upload-queue" id="upload-queue"></ul>
</section>

<ul class="photo-grid" id="photo-grid">
    <?php foreach ($photos as $photo): ?>
        <?= photo_card_html($photo, $album) ?>
    <?php endforeach; ?>
</ul>
<?php if (!$photos): ?><p class="empty" id="grid-empty">No photos yet — drop some above.</p><?php endif; ?>

<dialog id="album-settings" class="dialog">
    <form class="stack" data-action="album-update">
        <h2>Album settings</h2>
        <input type="hidden" name="albumId" value="<?= e($album['id']) ?>">
        <label>Title <input name="title" value="<?= e($album['title']) ?>" required></label>
        <label>URL slug <input name="slug" value="<?= e($album['slug']) ?>" pattern="[a-z0-9-]+"></label>
        <label>Description <textarea name="description" rows="3"><?= e($album['description']) ?></textarea></label>
        <label>Date <input type="date" name="taken_at" value="<?= e($album['taken_at'] ?? '') ?>">
            <span class="muted small">Leave empty to use the earliest photo’s date.</span></label>
        <fieldset class="check-group" data-multi="categories">
            <legend>Categories</legend>
            <?php if (!$categoryOptions): ?>
                <p class="muted small">Couldn’t load categories from the site — check <code>site_url</code> in config.php.</p>
            <?php endif; ?>
            <?php foreach ($categoryOptions as $slug => $catTitle): ?>
                <label><input type="checkbox" name="categories" value="<?= e($slug) ?>" <?= in_array($slug, $albumCategories, true) ? 'checked' : '' ?>>
                    <?= e($catTitle ?? $slug . ' (removed on site)') ?></label>
            <?php endforeach; ?>
        </fieldset>
        <label>Tags <input name="tags" value="<?= e(implode(', ', $albumTags)) ?>" placeholder="e.g. Aarhus, Night, Drone" autocomplete="off" data-tags-input>
            <span class="muted small">Comma-separated. Tags create their own pages on the site.</span></label>
        <?php if ($tagSuggestions): ?>
            <div class="tag-suggestions" aria-label="Existing tags">
                <?php foreach (array_slice($tagSuggestions, 0, 40) as $tag): ?>
                    <button type="button" class="chip chip--button" data-add-tag="<?= e($tag) ?>">+ <?= e($tag) ?></button>
                <?php endforeach; ?>
            </div>
        <?php endif; ?>
        <fieldset class="stack stack--tight">
            <legend>Share with clients</legend>
            <label>Email addresses <textarea name="shared_with" rows="2" placeholder="client@example.com, other@example.com" autocomplete="off"><?= e(implode(', ', $sharedWith)) ?></textarea>
                <span class="muted small">They see this album on the site’s account page after signing in with Intastellar using that email — also while the album is private.</span></label>
            <input type="hidden" name="share_downloads" value="0">
            <label class="check"><input type="checkbox" name="share_downloads" value="1" <?= !empty($album['share_downloads']) ? 'checked' : '' ?>> Let them download the originals</label>
            <input type="hidden" name="send_invites" value="0">
            <label class="check"><input type="checkbox" name="send_invites" value="1" checked> Email an invite to newly added addresses</label>
            <div class="invite-row">
                <label class="invite-locale">Invite language
                    <select name="invite_locale">
                        <option value="da">Dansk</option>
                        <option value="en">English</option>
                        <option value="de">Deutsch</option>
                    </select>
                </label>
                <?php if ($sharedWith): ?>
                    <button type="button" class="button button--small" data-album-invite="<?= e($album['id']) ?>">Send invite again to all</button>
                <?php endif; ?>
                <?php if ($album['visibility'] === 'private'): ?>
                    <button type="button" class="button button--small" data-album-reset-links="<?= e($album['id']) ?>" title="Every image link handed out so far stops working">Reset private links</button>
                <?php endif; ?>
            </div>
            <span class="muted small">The email explains how to create a free Intastellar account if they don’t have one.</span>
        </fieldset>
        <fieldset class="segmented">
            <legend>Visibility</legend>
            <label><input type="radio" name="visibility" value="private" <?= $album['visibility'] === 'private' ? 'checked' : '' ?>> Private</label>
            <label><input type="radio" name="visibility" value="public" <?= $album['visibility'] === 'public' ? 'checked' : '' ?>> Public</label>
        </fieldset>
        <div class="dialog-actions dialog-actions--split">
            <button type="button" class="button button--danger" data-album-delete="<?= e($album['id']) ?>">Delete album</button>
            <span>
                <button type="button" class="button" data-close-dialog>Cancel</button>
                <button type="submit" class="button button--primary">Save</button>
            </span>
        </div>
    </form>
</dialog>

<dialog id="photo-edit" class="dialog dialog--wide">
    <form class="photo-edit" data-action="photo-update">
        <img class="photo-edit-preview" alt="">
        <div class="stack">
            <h2 class="photo-edit-name"></h2>
            <p class="muted small photo-edit-meta"></p>
            <input type="hidden" name="photoId">
            <input type="hidden" name="albumId" value="<?= e($album['id']) ?>">
            <label>Title <input name="title"></label>
            <label>Alt text <textarea name="alt" rows="2" placeholder="Describe the image for screen readers"></textarea></label>
            <div class="button-row">
                <button type="button" class="button" data-photo-action="cover">Use as cover</button>
                <a class="button" data-photo-action="original" href="#">Download original</a>
                <button type="button" class="button button--danger" data-photo-action="delete">Delete</button>
            </div>
            <div class="dialog-actions">
                <button type="button" class="button" data-close-dialog>Close</button>
                <button type="submit" class="button button--primary">Save</button>
            </div>
        </div>
    </form>
</dialog>
