"""Shared scoring contract. Billing value is used for prioritization only."""

from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, model_validator

AccountID = Annotated[str, Field(pattern=r"^[a-zA-Z0-9][a-zA-Z0-9 ._-]{0,63}$")]
FEATURES = (
    "tenure_months", "inactive_days", "active_days_30d",
    "tickets_30d", "failed_payments_30d", "annual_plan",
)


class Account(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, allow_inf_nan=False)

    customer_id: AccountID
    monthly_revenue: float = Field(ge=0, le=10_000_000)
    tenure_months: int = Field(ge=0, le=1200)
    inactive_days: int = Field(ge=0, le=3650)
    active_days_30d: int = Field(ge=0, le=30)
    tickets_30d: int = Field(ge=0, le=1000)
    failed_payments_30d: int = Field(ge=0, le=100)
    annual_plan: int = Field(ge=0, le=1)

    @model_validator(mode="after")
    def check_consistency(self):
        if self.active_days_30d > max(0, 30 - self.inactive_days):
            raise ValueError("Active days overlap the inactive period")
        if not self.active_days_30d and self.inactive_days < 30:
            raise ValueError("Zero active days requires 30 or more inactive days")
        return self


class Batch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    customers: list[Account] = Field(min_length=1, max_length=5000)

    @model_validator(mode="after")
    def check_ids(self):
        if len({a.customer_id for a in self.customers}) != len(self.customers):
            raise ValueError("Duplicate customer IDs")
        return self
