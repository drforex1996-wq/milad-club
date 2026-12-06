-- =====================================================================
-- Feature registry seed. Mirrors src/lib/features/registry.ts.
-- Defaults follow the master spec (section 05).
-- =====================================================================

insert into feature_flags (key, name_fa, description_fa, category, phase, is_core, enabled, depends_on, sort_order) values
  -- Core: always on, cannot be disabled
  ('authentication',  'احراز هویت',            'ورود امن ادمین‌ها به پنل و شناسایی اعضا در ربات.', 'core', 1, true, true, '{}', 1),
  ('authorization',   'کنترل دسترسی',          'بررسی نقش و مجوز در تمام درخواست‌های پنل و ربات.', 'core', 1, true, true, '{}', 2),
  ('team_management', 'مدیریت تیم',             'تعریف اعضا، عنوان‌های شغلی، مسئولیت‌ها و اتصال به ربات.', 'core', 1, true, true, '{}', 3),
  ('feature_control', 'مرکز مدیریت قابلیت‌ها', 'روشن و خاموش کردن ماژول‌ها بدون تغییر کد.', 'core', 1, true, true, '{}', 4),

  -- Enabled by default
  ('content_calendar',     'تقویم محتوایی',       'برنامه‌ریزی محتوا برای هر پلتفرم.', 'content', 2, false, true, '{}', 10),
  ('task_management',      'مدیریت وظایف',        'تعریف، پیگیری و تغییر وضعیت وظایف.', 'operations', 2, false, true, '{}', 11),
  ('daily_warmup',         'پیام صبحگاهی',        'ارسال برنامه روزانه به هر عضو.', 'operations', 2, false, true, '{}', 12),
  ('daily_checkout',       'گزارش پایان روز',     'دریافت وضعیت فعالیت‌ها در پایان روز کاری.', 'operations', 2, false, true, '{}', 13),
  ('interactive_reporting','گزارش‌گیری تعاملی',  'فرم‌های گزارش منومحور با منطق شرطی.', 'operations', 2, false, true, '{}', 14),
  ('publication_tracking', 'پیگیری انتشار',       'ثبت وضعیت انتشار هر محتوا در هر پلتفرم.', 'content', 2, false, true, '{content_calendar}', 15),
  ('delay_alerts',         'هشدار تأخیر',         'هشدار ددلاین، تأخیر و موارد معوق.', 'operations', 2, false, true, '{}', 16),
  ('weekly_report',        'گزارش مدیریتی هفتگی', 'گزارش جمعه برای ادمین‌های منتخب.', 'reports', 4, false, true, '{}', 17),

  -- Disabled by default
  ('midday_check',               'بررسی میان‌روز',          'پرسش وضعیت در میانه روز.', 'operations', 2, false, false, '{}', 30),
  ('content_approval',           'تأیید محتوا',             'ارسال خروجی برای تأیید ادمین پیش از انتشار.', 'content', 3, false, false, '{content_calendar}', 31),
  ('quality_scoring',            'امتیاز کیفیت',            'امتیازدهی کلی یا چندمعیاره به محتوا.', 'content', 3, false, false, '{content_calendar}', 32),
  ('smart_media_distribution',   'توزیع هوشمند رسانه',     'ارسال فایل داخل ربات و توزیع با file_id.', 'content', 3, false, false, '{}', 33),
  ('manager_approval_reminders', 'یادآوری تأیید مدیر',     'پیگیری تأییدهای عقب‌افتاده مدیران.', 'content', 3, false, false, '{content_approval}', 34),
  ('workload_management',        'مدیریت ظرفیت کاری',      'تشخیص فشار کاری و بازتوزیع وظایف.', 'operations', 5, false, false, '{task_management}', 35),
  ('campaign_management',        'مدیریت کمپین',            'تعریف کمپین و پیگیری عملکرد آن.', 'content', 5, false, false, '{}', 36),
  ('idea_bank',                  'بانک ایده',               'ثبت و بررسی ایده‌ها از طریق ربات.', 'content', 5, false, false, '{}', 37),
  ('smart_archive',              'آرشیو هوشمند محتوا',     'جست‌وجو در سوابق محتوا.', 'content', 5, false, false, '{content_calendar}', 38),
  ('monthly_report',             'گزارش مدیریتی ماهانه',   'گزارش عملکرد ماهانه.', 'reports', 4, false, false, '{}', 39),
  ('ai_assistant',               'دستیار مدیریتی هوشمند',  'پاسخ به پرسش‌های مدیریتی بر پایه داده‌های سیستم.', 'ai', 5, false, false, '{}', 40),
  ('ai_performance_analysis',    'تحلیل هوشمند عملکرد',    'تحلیل هوش مصنوعی در گزارش هفتگی.', 'ai', 5, false, false, '{weekly_report}', 41);
