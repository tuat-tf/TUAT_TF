-- メニューの削除を編集と同じ条件にそろえる。
-- 以前は、ブロック長が担当ブロックの他人のメニューを編集できるのに削除できなかった。
-- 何度実行しても同じ結果になる。
DROP POLICY IF EXISTS menus_delete ON public.practice_menus;
CREATE POLICY menus_delete ON public.practice_menus FOR DELETE TO authenticated
USING ((auth.uid()=author_id AND public.can_create_menu()) OR public.can_manage_members() OR public.can_edit_block_menu(target_block));

NOTIFY pgrst, 'reload schema';
