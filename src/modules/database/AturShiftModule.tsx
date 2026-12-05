import React from 'react';
import { DEFAULT_SHIFT_SCHEDULES, useShiftSchedules } from '../../hooks/useMonitoringQueries';
import { useServerTime } from '../../hooks/useServerTime';
import { ShiftScheduleSettingsPanel } from '../suhu/ShiftScheduleSettingsPanel';
import { SkeletonCard } from '../../components/ui/SkeletonShimmer';

export const AturShiftModule: React.FC = () => {
  const { data: schedules = DEFAULT_SHIFT_SCHEDULES, isLoading } = useShiftSchedules();
  const { wibDate } = useServerTime(30_000);

  return (
    <div className="w-full px-3 sm:px-5 lg:px-6 py-4 sm:py-5 pb-20">
      {isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <SkeletonCard />
          <SkeletonCard />
          <SkeletonCard />
        </div>
      ) : (
        <ShiftScheduleSettingsPanel schedules={schedules} defaultDate={wibDate} />
      )}
    </div>
  );
};
