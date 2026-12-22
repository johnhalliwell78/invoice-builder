// Generated from springdoc by pnpm contract:generate. Do not edit.
export interface paths {
    "/api/v1/invoices": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List invoices with optional filters */
        get: operations["list_2"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/invoices/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get invoice with line items */
        get: operations["get_1"];
        /** Update a draft invoice */
        put: operations["update_2"];
        post?: never;
        /** Delete a draft invoice */
        delete: operations["delete_1"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/invoices/{id}/email-preview": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Preview the invoice email content (recipient, subject, body) */
        get: operations["emailPreview"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/invoices/{id}/issue-credit-note": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Issue a draft credit note, reducing the invoice's balance */
        post: operations["issueCreditNote"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/invoices/{id}/send": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Send invoice (DRAFT → SENT) with optional email overrides */
        post: operations["send"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/invoices/preview-totals": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post: operations["preview"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/public/invoices/{token}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** View an invoice by its public token (anonymous) */
        get: operations["view"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/receivables": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get: operations["list_7"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/v1/reports/cash-activity": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Receipts and reversals by booking date, up to 31 days inclusive */
        get: operations["cashActivity"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
}
export type webhooks = Record<string, never>;
export interface components {
    schemas: {
        Address: {
            city?: string;
            country?: string;
            state?: string;
            street?: string;
            zip?: string;
        };
        AgeBucket: {
            amount: string;
            /** Format: int64 */
            count: number;
            /** @enum {string} */
            key: "CURRENT" | "D1_30" | "D31_60" | "D61_90" | "D91_PLUS";
        };
        ApiResponseCashActivityResponse: {
            data?: components["schemas"]["CashActivityResponse"];
            meta?: {
                [key: string]: Record<string, never>;
            };
        };
        ApiResponseEmailPreviewResponse: {
            data?: components["schemas"]["EmailPreviewResponse"];
            meta?: {
                [key: string]: Record<string, never>;
            };
        };
        ApiResponseInvoiceResponse: {
            data?: components["schemas"]["InvoiceResponse"];
            meta?: {
                [key: string]: Record<string, never>;
            };
        };
        ApiResponsePageResponseInvoiceListItem: {
            data?: components["schemas"]["PageResponseInvoiceListItem"];
            meta?: {
                [key: string]: Record<string, never>;
            };
        };
        ApiResponsePreviewTotals: {
            data?: components["schemas"]["PreviewTotals"];
            meta?: {
                [key: string]: Record<string, never>;
            };
        };
        ApiResponsePublicInvoiceResponse: {
            data?: components["schemas"]["PublicInvoiceResponse"];
            meta?: {
                [key: string]: Record<string, never>;
            };
        };
        ApiResponseReceivablesResponse: {
            data?: components["schemas"]["ReceivablesResponse"];
            meta?: {
                [key: string]: Record<string, never>;
            };
        };
        CashActivityResponse: {
            events: components["schemas"]["CashEvent"][];
            /** Format: date */
            from: string;
            /** Format: date-time */
            readAt: string;
            /** Format: date */
            to: string;
            totals: components["schemas"]["CashTotals"][];
        };
        CashEvent: {
            amount: string;
            currency: string;
            /** Format: uuid */
            eventId: string;
            hasReversal: boolean;
            /** Format: uuid */
            invoiceId: string;
            invoiceNumber: string;
            /** @enum {string} */
            kind: "RECEIPT" | "REVERSAL";
            /** @enum {string} */
            method: "BANK_TRANSFER" | "CARD" | "CASH" | "PAYPAL" | "OTHER";
            /** Format: date */
            occurredOn: string;
            /** Format: uuid */
            paymentId: string;
        };
        CashTotals: {
            currency: string;
            net: string;
            received: string;
            reversed: string;
        };
        EmailPreviewResponse: {
            body?: string;
            draftRevision: string;
            recipientEmail?: string;
            subject?: string;
        };
        InvoiceListItem: {
            amountDue: string;
            amountPaid?: number;
            creditedAmount: string;
            currency?: string;
            /** Format: uuid */
            customerId?: string;
            customerName?: string;
            /** @enum {string} */
            docType?: "INVOICE" | "ESTIMATE" | "CREDIT_NOTE";
            /** Format: date */
            dueDate?: string;
            /** Format: uuid */
            id?: string;
            invoiceNumber?: string;
            /** Format: date */
            issueDate?: string;
            overpayment: string;
            /** @enum {string} */
            status?: "DRAFT" | "SENT" | "VIEWED" | "PAID" | "OVERDUE" | "CANCELLED" | "APPROVED" | "DECLINED";
            total?: number;
        };
        InvoiceRequest: {
            currency?: string;
            /** Format: uuid */
            customerId: string;
            discountAmount?: number;
            /** @enum {string} */
            docType?: "INVOICE" | "ESTIMATE" | "CREDIT_NOTE";
            /** Format: date */
            dueDate: string;
            /** Format: date */
            issueDate: string;
            lineItems: components["schemas"]["LineItemRequest"][];
            notes?: string;
            template?: string;
            terms?: string;
        };
        InvoiceResponse: {
            amountDue: string;
            amountPaid?: number;
            /** Format: uuid */
            convertedInvoiceId?: string;
            /** Format: date-time */
            createdAt?: string;
            creditedAmount: string;
            /** Format: uuid */
            creditedInvoiceId?: string;
            currency?: string;
            /** Format: uuid */
            customerId?: string;
            discountAmount?: number;
            /** @enum {string} */
            docType?: "INVOICE" | "ESTIMATE" | "CREDIT_NOTE";
            draftRevision: string;
            /** Format: date */
            dueDate?: string;
            /** Format: uuid */
            id?: string;
            invoiceNumber?: string;
            /** Format: date */
            issueDate?: string;
            lineItems?: components["schemas"]["LineItemResponse"][];
            notes?: string;
            overpayment: string;
            /** Format: date-time */
            paidAt?: string;
            publicToken?: string;
            /** Format: date-time */
            sentAt?: string;
            /** @enum {string} */
            status?: "DRAFT" | "SENT" | "VIEWED" | "PAID" | "OVERDUE" | "CANCELLED" | "APPROVED" | "DECLINED";
            subtotal?: number;
            taxTotal?: number;
            template?: string;
            terms?: string;
            total?: number;
            /** Format: date-time */
            updatedAt?: string;
            /** Format: date-time */
            viewedAt?: string;
        };
        Issuer: {
            address?: components["schemas"]["Address"];
            name?: string;
            taxId?: string;
        };
        LineItemRequest: {
            description: string;
            discountPercent?: number;
            quantity: number;
            taxRate?: number;
            unitPrice: number;
        };
        LineItemResponse: {
            amount?: number;
            description?: string;
            discountPercent?: number;
            /** Format: uuid */
            id?: string;
            quantity?: number;
            /** Format: int32 */
            sortOrder?: number;
            taxRate?: number;
            unitPrice?: number;
        };
        Pageable: {
            /** Format: int32 */
            page?: number;
            /** Format: int32 */
            size?: number;
            sort?: string[];
        };
        PageResponseInvoiceListItem: {
            content?: components["schemas"]["InvoiceListItem"][];
            first?: boolean;
            last?: boolean;
            /** Format: int32 */
            page?: number;
            /** Format: int32 */
            size?: number;
            /** Format: int64 */
            totalElements?: number;
            /** Format: int32 */
            totalPages?: number;
        };
        PreviewRequest: {
            discountAmount?: number;
            lineItems: components["schemas"]["LineItemRequest"][];
        };
        PreviewTotals: {
            discountAmount: string;
            subtotal: string;
            taxTotal: string;
            total: string;
        };
        PublicInvoiceResponse: {
            amountDue: string;
            amountPaid?: number;
            creditedAmount: string;
            currency?: string;
            discountAmount?: number;
            /** @enum {string} */
            docType?: "INVOICE" | "ESTIMATE" | "CREDIT_NOTE";
            /** Format: date */
            dueDate?: string;
            invoiceNumber?: string;
            /** Format: date */
            issueDate?: string;
            issuer?: components["schemas"]["Issuer"];
            lineItems?: components["schemas"]["LineItemResponse"][];
            notes?: string;
            overpayment: string;
            paymentEnabled?: boolean;
            recipient?: components["schemas"]["Recipient"];
            /** @enum {string} */
            status?: "DRAFT" | "SENT" | "VIEWED" | "PAID" | "OVERDUE" | "CANCELLED" | "APPROVED" | "DECLINED";
            subtotal?: number;
            taxTotal?: number;
            terms?: string;
            total?: number;
        };
        ReceivableRow: {
            amountDue: string;
            amountPaid: string;
            /** @enum {string} */
            bucket: "CURRENT" | "D1_30" | "D31_60" | "D61_90" | "D91_PLUS";
            creditedAmount: string;
            currency: string;
            customerName: string;
            /** Format: int32 */
            daysPastDue: number;
            /** Format: date */
            dueDate: string;
            /** Format: uuid */
            id: string;
            number: string;
            total: string;
        };
        ReceivablesResponse: {
            buckets: components["schemas"]["AgeBucket"][];
            /** Format: date */
            businessDate: string;
            currency: string;
            /** Format: int32 */
            page: number;
            rows: components["schemas"]["ReceivableRow"][];
            /** Format: int32 */
            size: number;
            summaries: components["schemas"]["ReceivableSummary"][];
            /** Format: int64 */
            totalElements: number;
        };
        ReceivableSummary: {
            currency: string;
            open: string;
            pastDue: string;
        };
        Recipient: {
            address?: components["schemas"]["Address"];
            name?: string;
        };
        SendInvoiceRequest: {
            bcc?: string[];
            cc?: string[];
            emailSkipped?: boolean;
            message?: string;
            recipientEmail?: string;
            skipEmail?: boolean;
            subject?: string;
        };
    };
    responses: never;
    parameters: never;
    requestBodies: never;
    headers: never;
    pathItems: never;
}
export type $defs = Record<string, never>;
export interface operations {
    list_2: {
        parameters: {
            query: {
                customerId?: string;
                docType?: "INVOICE" | "ESTIMATE" | "CREDIT_NOTE";
                from?: string;
                pageable: components["schemas"]["Pageable"];
                status?: "DRAFT" | "SENT" | "VIEWED" | "PAID" | "OVERDUE" | "CANCELLED" | "APPROVED" | "DECLINED";
                to?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "*/*": components["schemas"]["ApiResponsePageResponseInvoiceListItem"];
                };
            };
        };
    };
    get_1: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "*/*": components["schemas"]["ApiResponseInvoiceResponse"];
                };
            };
        };
    };
    update_2: {
        parameters: {
            query?: never;
            header: {
                "X-Draft-Revision": string;
            };
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["InvoiceRequest"];
            };
        };
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "*/*": components["schemas"]["ApiResponseInvoiceResponse"];
                };
            };
        };
    };
    delete_1: {
        parameters: {
            query?: never;
            header: {
                "X-Draft-Revision": string;
            };
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
        };
    };
    emailPreview: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "*/*": components["schemas"]["ApiResponseEmailPreviewResponse"];
                };
            };
        };
    };
    issueCreditNote: {
        parameters: {
            query?: never;
            header: {
                "X-Draft-Revision": string;
            };
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "*/*": components["schemas"]["ApiResponseInvoiceResponse"];
                };
            };
        };
    };
    send: {
        parameters: {
            query?: never;
            header: {
                "X-Draft-Revision": string;
            };
            path: {
                id: string;
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": components["schemas"]["SendInvoiceRequest"];
            };
        };
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "*/*": components["schemas"]["ApiResponseInvoiceResponse"];
                };
            };
        };
    };
    preview: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PreviewRequest"];
            };
        };
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "*/*": components["schemas"]["ApiResponsePreviewTotals"];
                };
            };
        };
    };
    view: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                token: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "*/*": components["schemas"]["ApiResponsePublicInvoiceResponse"];
                };
            };
        };
    };
    list_7: {
        parameters: {
            query?: {
                bucket?: "ALL" | "PAST_DUE" | "CURRENT" | "D1_30" | "D31_60" | "D61_90" | "D91_PLUS";
                currency?: string;
                customerId?: string;
                page?: number;
                size?: number;
                sort?: "OLDEST" | "NEWEST";
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "*/*": components["schemas"]["ApiResponseReceivablesResponse"];
                };
            };
        };
    };
    cashActivity: {
        parameters: {
            query: {
                from: string;
                to: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "*/*": components["schemas"]["ApiResponseCashActivityResponse"];
                };
            };
        };
    };
}
