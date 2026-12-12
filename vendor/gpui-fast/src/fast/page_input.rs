//! A retained page may outlive its element. Only a hitbox in the final frame
//! (including one replayed from the view cache) grants it input.
#[derive(Default)]
pub(super) struct PageInput<H> {
    pub hitbox: Option<H>,
    pub active: bool,
}

impl<H: Copy + Eq> PageInput<H> {
    pub fn reconcile(&mut self, live: impl Iterator<Item = H>) {
        self.active = self.hitbox.is_some_and(|id| live.into_iter().any(|h| h == id));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn live_cached_omitted_and_restored() {
        let mut page = PageInput { hitbox: Some(12), active: false };
        for ids in [[11,12], [12,13]] { page.reconcile(ids.into_iter()); assert!(page.active); }
        page.reconcile([11,13].into_iter()); assert!(!page.active);
        page.hitbox = Some(19);
        page.reconcile([19].into_iter()); assert!(page.active);
    }
    #[test]
    fn parked_cannot_reuse_old_hitbox() {
        let mut page = PageInput { hitbox: Some(2), active: true };
        page.hitbox = None;
        page.reconcile([2].into_iter()); assert!(!page.active);
    }
}
