-- Funções de gatilho não podem ser chamadas pela API; e_equipe/e_admin só por usuários logados (usadas no RLS)
revoke execute on function public.aplicar_movimento(), public.novo_perfil(), public.registrar_etapa(), public.tocar_atualizado() from public, anon, authenticated;
revoke execute on function public.e_equipe(), public.e_admin() from public, anon;
grant execute on function public.e_equipe(), public.e_admin() to authenticated;
-- stripe_eventos: acesso só pelo servidor (service role); política explícita de negação para documentar
create policy ninguem on stripe_eventos for all to anon, authenticated using (false) with check (false);
