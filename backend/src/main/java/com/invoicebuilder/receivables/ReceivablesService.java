package com.invoicebuilder.receivables;

import com.invoicebuilder.receivables.ReceivablesQuery.AgeTotal;
import com.invoicebuilder.receivables.ReceivablesResponse.Age;
import com.invoicebuilder.receivables.ReceivablesResponse.AgeBucket;
import com.invoicebuilder.receivables.ReceivablesResponse.ReceivableSummary;
import com.invoicebuilder.tenant.Tenant;
import com.invoicebuilder.tenant.TenantContext;
import com.invoicebuilder.tenant.TenantRepository;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.LocalDate;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

import static com.invoicebuilder.receivables.ReceivablesResponse.decimal;

@Service
public class ReceivablesService {
    private final ReceivablesQuery query;
    private final TenantRepository tenants;
    private final Clock clock;

    public ReceivablesService(ReceivablesQuery query, TenantRepository tenants, Clock clock) {
        this.query = query;
        this.tenants = tenants;
        this.clock = clock;
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public ReceivablesResponse list(ReceivablesFilter filter) {
        UUID tenant = TenantContext.require();
        filter.validatePageSize();
        LocalDate today = LocalDate.now(clock);
        var totals = query.summary(tenant, today, filter.customerId());
        String selected;
        if (filter.currency() == null) {
            // Old rows may predate currency validation. Disclose their totals separately,
            // but never select a code that cannot be requested by the client.
            String preferred = tenants.findById(tenant).map(Tenant::getDefaultCurrency)
                    .filter(code -> code.matches("[A-Z]{3}")).orElse("USD");
            selected = totals.containsKey(preferred) ? preferred : totals.keySet().stream()
                    .filter(code -> code.matches("[A-Z]{3}")).findFirst().orElse(preferred);
        } else {
            selected = filter.currency().toUpperCase(Locale.ROOT);
        }
        var summaries = totals.entrySet().stream().map(e -> new ReceivableSummary(e.getKey(),
                decimal(e.getValue().open()), decimal(e.getValue().pastDue()))).toList();
        Map<Age, AgeTotal> active = totals.containsKey(selected) ? totals.get(selected).buckets() : Map.of();
        List<AgeBucket> buckets = Arrays.stream(Age.values()).map(age -> {
            AgeTotal value = active.get(age);
            return value == null ? new AgeBucket(age, 0, "0.00")
                    : new AgeBucket(age, value.count(), decimal(value.amount()));
        }).toList();
        var included = buckets.stream().filter(b -> filter.bucket().includes(b.key())).toList();
        long count = included.stream().mapToLong(AgeBucket::count).sum();
        var rows = query.page(tenant, today, filter, selected, included.stream().map(b -> b.key().name()).toList());
        return new ReceivablesResponse(today, selected, summaries, buckets, filter.page(), filter.size(), count, rows);
    }
}
