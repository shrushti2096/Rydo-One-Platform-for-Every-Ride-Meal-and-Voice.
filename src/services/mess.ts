import { supabase } from '../lib/supabase';

export async function fetchPublishedMessMenu() {
  return supabase
    .from('mess_menu')
    .select('id, menu_date, day_of_week, meal_type, dish_name, is_veg')
    .order('menu_date', { ascending: true })
    .order('meal_type', { ascending: true });
}

export async function fetchActiveDishes() {
  return supabase
    .from('dishes')
    .select('id, name, meal_type, is_veg, active')
    .eq('active', true)
    .order('meal_type', { ascending: true })
    .order('name', { ascending: true });
}

export async function fetchLatestVotingPoll() {
  return supabase
    .from('voting_polls')
    .select('id, title, closes_at, is_open')
    .order('closes_at', { ascending: false })
    .limit(1)
    .maybeSingle();
}

export async function fetchDishVoteTotals(pollId?: string | null) {
  return supabase.rpc('get_dish_vote_totals', { p_poll_id: pollId ?? null });
}

export async function fetchCurrentVoteDate() {
  return supabase.rpc('get_current_vote_date');
}

export async function fetchMealDemandTotals(
  mealDate: string,
  mealType: string,
  messGroup: string
) {
  return supabase.rpc('get_meal_demand_totals', {
    p_meal_date: mealDate,
    p_meal_type: mealType,
    p_mess_group: messGroup,
  });
}
