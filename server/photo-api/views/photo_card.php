<?php defined('PHOTO_API') || exit; $isCover = $album['cover_photo_id'] === $photo['id']; ?>
<li class="photo-card" data-photo-id="<?= e($photo['id']) ?>" data-taken="<?= e($photo['taken_at'] ?? '') ?>"
    data-title="<?= e($photo['title']) ?>" data-alt="<?= e($photo['alt']) ?>"
    data-name="<?= e($photo['original_name']) ?>" data-meta="<?= e(photo_meta_line($photo)) ?>">
    <button type="button" class="photo-thumb" data-photo-action="edit" aria-label="Edit <?= e($photo['original_name']) ?>">
        <img src="<?= e(dashboard_thumb($photo)) ?>" alt="<?= e($photo['alt']) ?>" loading="lazy"
             width="<?= (int) $photo['width'] ?>" height="<?= (int) $photo['height'] ?>">
        <?php if ($isCover): ?><span class="badge">Cover</span><?php endif; ?>
    </button>
    <span class="photo-name small" title="<?= e($photo['original_name']) ?>"><?= e($photo['title'] ?: $photo['original_name']) ?></span>
</li>
