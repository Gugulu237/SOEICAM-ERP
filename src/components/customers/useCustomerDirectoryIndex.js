import {useQuery} from '@tanstack/react-query';
import {invokeFieldOps} from '@/lib/field-ops';

export default function useCustomerDirectoryIndex(session) {
  return useQuery({
    queryKey:['customer-directory-index',session.user?.id,session.employee?.id],
    enabled:!session.loading,
    queryFn:async () => {
      const {data} = await invokeFieldOps({action:'customerDirectoryIndex'});
      if (data.error) throw Error(data.error);
      return data;
    },
  });
}
